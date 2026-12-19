import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  ALL_FORMATS,
  BlobSource,
  Input,
  UrlSource,
  VideoSampleSink,
  type VideoSample,
} from 'mediabunny';
import type {
  EditDecisionList,
  ExportProgress,
  VideoMetadata,
} from '../types/edl';
import {
  computeOutputDimensions,
  drawCompositedFrame,
  mapOutputTimeToSource,
  type TimelinePoint,
} from './edlUtils';
import { renderAnimatedCaptions } from './captionRenderer';
import { renderMotionGraphics } from './motionGraphics';
import {
  getCanvasColorFilter,
  renderVisualEffectsAndTransitions,
} from './visualEffects';
import { evaluateReframeAtSourceTime } from './smartReframe';
import {
  drawScreenStudioFrame,
  evaluateFocalZoomAtTime,
} from './screenStudioRenderer';
import {
  renderBrandWatermark,
  renderChannelIntroFrame,
  renderChannelOutroFrame,
  renderChapterCardFrame,
} from './introAndChapterRenderer';
import { preloadBrandLogoImage } from './brandKitStore';
import { preloadBRollImages, renderBRollOverlay } from './brollEngine';

export interface ExportMp4Options {
  /** Original File handles when available (fastest zero-fetch BlobSource for WebCodecs decoding) */
  clipFiles?: File[];
  videoUrls: string[];
  clipMetadatas: VideoMetadata[];
  metadata: VideoMetadata;
  edl: EditDecisionList;
  editedPcm: Float32Array;
  sampleRate: number;
  fps?: number;
  maxDimension?: 1080 | 720;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

export interface ClipTimestampRun {
  clipIndex: number;
  timestamps: number[];
}

export interface PlannedExportFrame {
  frameIdx: number;
  outputTimeSec: number;
  mapped: TimelinePoint;
  /** Index into the clip's monotonic run list (only set for video frames) */
  clipRunIndex?: number;
}

/**
 * Plans all export frames up front and groups each clip's video timestamps into
 * monotonically non-decreasing runs so hardware VideoDecoder decodes every GOP
 * sequentially (at most once) instead of random-seeking on every frame.
 */
export function buildExportFramePlan(
  edl: EditDecisionList,
  fps: number,
  clipBoundsByIndex?: Map<number, { minTime: number; maxTime: number }>
): {
  frames: PlannedExportFrame[];
  runsByClip: Map<number, ClipTimestampRun[]>;
} {
  const totalFrames = Math.max(1, Math.ceil(edl.outputDurationSec * fps));
  const frames: PlannedExportFrame[] = [];
  const runsByClip = new Map<number, ClipTimestampRun[]>();
  const lastTimeByClip = new Map<number, number>();

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    const outputTimeSec = frameIdx / fps;
    const mapped = mapOutputTimeToSource(edl, outputTimeSec);
    if (!mapped) break;

    const kind = mapped.segment.kind;
    if (kind === 'intro' || kind === 'chapter' || kind === 'outro') {
      frames.push({ frameIdx, outputTimeSec, mapped });
      continue;
    }

    const clipIndex = mapped.segment.clipIndex ?? 0;
    const bounds = clipBoundsByIndex?.get(clipIndex);
    let clampedSourceTime = Math.max(0, mapped.sourceTime);
    if (bounds) {
      clampedSourceTime = Math.max(
        bounds.minTime,
        Math.min(bounds.maxTime, clampedSourceTime)
      );
    }

    let runs = runsByClip.get(clipIndex);
    if (!runs) {
      runs = [];
      runsByClip.set(clipIndex, runs);
    }

    const prevTime = lastTimeByClip.get(clipIndex);
    if (
      runs.length === 0 ||
      (prevTime !== undefined && clampedSourceTime < prevTime - 1e-4)
    ) {
      runs.push({ clipIndex, timestamps: [clampedSourceTime] });
    } else {
      runs[runs.length - 1].timestamps.push(clampedSourceTime);
    }
    lastTimeByClip.set(clipIndex, clampedSourceTime);

    frames.push({
      frameIdx,
      outputTimeSec,
      mapped,
      clipRunIndex: runs.length - 1,
    });
  }

  return { frames, runsByClip };
}

interface FastClipDecoder {
  input: Input;
  sink: VideoSampleSink;
  minTime: number;
  maxTime: number;
  activeRunIndex: number;
  activeIterator: AsyncGenerator<VideoSample | null, void, unknown> | null;
  lastSample: VideoSample | null;
  failed: boolean;
}

async function tryInitFastClipDecoder(
  file: File | undefined,
  url: string
): Promise<FastClipDecoder | null> {
  if (typeof VideoDecoder === 'undefined') return null;

  let input: Input | null = null;
  try {
    const source = file ? new BlobSource(file) : new UrlSource(url);
    input = new Input({
      formats: ALL_FORMATS,
      source,
    });
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      input.dispose();
      return null;
    }
    const decodable = await track.canDecode();
    if (!decodable) {
      input.dispose();
      return null;
    }

    const firstTs = (await track.getFirstTimestamp()) ?? 0;
    const rawDur = await track.computeDuration();
    const minTime = Number.isFinite(firstTs) ? Math.max(0, firstTs) : 0;
    const maxTime =
      Number.isFinite(rawDur) && rawDur > minTime
        ? Math.max(minTime, rawDur - 0.005)
        : Number.POSITIVE_INFINITY;

    return {
      input,
      sink: new VideoSampleSink(track),
      minTime,
      maxTime,
      activeRunIndex: -1,
      activeIterator: null,
      lastSample: null,
      failed: false,
    };
  } catch {
    try {
      input?.dispose();
    } catch {
      // ignore
    }
    return null;
  }
}

async function getNextFastVideoSample(
  decoder: FastClipDecoder,
  runIndex: number,
  runs: ClipTimestampRun[]
): Promise<VideoSample | null> {
  if (decoder.failed) return null;

  try {
    if (decoder.activeRunIndex !== runIndex || !decoder.activeIterator) {
      if (decoder.activeIterator) {
        try {
          await decoder.activeIterator.return();
        } catch {
          // ignore
        }
      }
      const run = runs[runIndex];
      if (!run) return null;
      decoder.activeRunIndex = runIndex;
      decoder.activeIterator = decoder.sink.samplesAtTimestamps(run.timestamps);
    }

    const result = await decoder.activeIterator.next();
    if (!result.done && result.value) {
      decoder.lastSample?.close();
      decoder.lastSample = result.value;
      return result.value;
    }
    return decoder.lastSample;
  } catch {
    decoder.failed = true;
    return null;
  }
}

async function loadFallbackVideoElement(url: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.src = url;
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error('Could not load video clip for export.'));
  });
  return v;
}

function seekVideoElement(
  video: HTMLVideoElement,
  timeSec: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const safeTime = Math.max(
      0,
      Math.min(timeSec, Math.max(0, video.duration - 0.01))
    );
    if (Math.abs(video.currentTime - safeTime) < 0.008 && video.readyState >= 2) {
      resolve();
      return;
    }

    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed to seek source video during export.'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = safeTime;
  });
}

async function pickSupportedVideoCodec(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig> {
  const candidates = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f'];
  const bitrate = width * height >= 1920 * 1080 ? 8_000_000 : 5_000_000;

  // Prefer realtime latencyMode first: disables B-frame reordering & lookahead for ~2x faster hardware encode
  const latencyModes: Array<'realtime' | 'quality'> = ['realtime', 'quality'];

  for (const latencyMode of latencyModes) {
    for (const codec of candidates) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration: 'prefer-hardware',
        latencyMode,
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support.supported) {
          return config;
        }
      } catch {
        // Try next codec
      }
    }
  }

  return {
    codec: 'avc1.42001f',
    width,
    height,
    bitrate,
    framerate: fps,
  };
}

export async function exportEditedMp4(options: ExportMp4Options): Promise<Blob> {
  const {
    clipFiles,
    videoUrls,
    clipMetadatas,
    metadata,
    edl,
    editedPcm,
    sampleRate,
    fps = 30,
    maxDimension = 1080,
    signal,
    onProgress,
  } = options;

  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    throw new Error(
      'WebCodecs is not supported in this browser. Please use Chrome, Edge, or Safari 16.4+.'
    );
  }

  onProgress?.({
    phase: 'preparing',
    percent: 0,
    currentFrame: 0,
    totalFrames: 0,
    fpsSpeed: 0,
  });

  const { width, height } = computeOutputDimensions(
    metadata.width,
    metadata.height,
    edl.aspectRatio,
    maxDimension
  );

  // Preload Brand Kit logo & B-Roll images/videos in parallel with clip decoder setup
  const brollVideos = new Map<string, HTMLVideoElement>();
  const fastDecoders: Array<FastClipDecoder | null> = new Array(
    videoUrls.length
  ).fill(null);
  const fallbackVideos = new Map<number, HTMLVideoElement>();

  const loadBrollVideos = async () => {
    for (const cue of edl.brollCues ?? []) {
      if (cue.assetKind === 'video' && !brollVideos.has(cue.assetId)) {
        const bv = document.createElement('video');
        bv.src = cue.assetUrl;
        bv.muted = true;
        bv.playsInline = true;
        bv.preload = 'auto';
        await new Promise<void>((resolve) => {
          bv.onloadeddata = () => resolve();
          bv.onerror = () => resolve();
        });
        brollVideos.set(cue.assetId, bv);
      }
    }
  };

  await Promise.all([
    preloadBrandLogoImage(edl.directorSettings?.channelBranding?.logoDataUrl),
    preloadBRollImages(edl.brollCues ?? []),
    loadBrollVideos(),
    ...videoUrls.map(async (url, idx) => {
      const fast = await tryInitFastClipDecoder(clipFiles?.[idx], url);
      if (fast) {
        fastDecoders[idx] = fast;
      } else {
        fallbackVideos.set(idx, await loadFallbackVideoElement(url));
      }
    }),
  ]);

  const clipBoundsByIndex = new Map<number, { minTime: number; maxTime: number }>();
  fastDecoders.forEach((dec, idx) => {
    if (dec) {
      clipBoundsByIndex.set(idx, { minTime: dec.minTime, maxTime: dec.maxTime });
    }
  });

  const { frames, runsByClip } = buildExportFramePlan(
    edl,
    fps,
    clipBoundsByIndex
  );
  const totalFrames = Math.max(1, frames.length);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not initialize 2D compositing canvas.');
  }

  // Reusable scratch canvas only used if a phone clip has non-zero rotation/flip metadata
  let rotCanvas: HTMLCanvasElement | null = null;
  let rotCtx: CanvasRenderingContext2D | null = null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height },
    audio: { codec: 'aac', numberOfChannels: 1, sampleRate },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  const videoConfig = await pickSupportedVideoCodec(width, height, fps);
  videoEncoder.configure(videoConfig);
  audioEncoder.configure({
    codec: 'mp4a.40.2',
    numberOfChannels: 1,
    sampleRate,
    bitrate: 128_000,
  });

  const startWallMs = performance.now();
  let lastProgressWallMs = 0;

  try {
    // 1. Encode mixed audio in larger 4096-frame chunks (4x fewer AudioData allocations & IPC calls)
    const chunkFrames = 4096;
    const reusableChunk = new Float32Array(chunkFrames);
    for (let offset = 0; offset < editedPcm.length; offset += chunkFrames) {
      if (signal?.aborted) throw new Error('Export cancelled.');
      if (encodeError) throw encodeError;

      const frameCount = Math.min(chunkFrames, editedPcm.length - offset);
      const dataBuf =
        frameCount === chunkFrames
          ? reusableChunk
          : new Float32Array(frameCount);
      dataBuf.set(editedPcm.subarray(offset, offset + frameCount));

      const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
      const audioData = new AudioData({
        format: 'f32',
        sampleRate,
        numberOfFrames: frameCount,
        numberOfChannels: 1,
        timestamp: timestampUs,
        data: dataBuf,
      });

      audioEncoder.encode(audioData);
      audioData.close();

      while (audioEncoder.encodeQueueSize > 32) {
        await new Promise((r) => setTimeout(r, 1));
      }
    }

    // 2. Encode video frames using sequential hardware VideoDecoder (fallback to HTMLVideoElement if needed)
    const frameDurationUs = Math.round(1_000_000 / fps);
    const settings = edl.directorSettings;
    const colorFilter = getCanvasColorFilter(settings?.colorGrade ?? 'natural');

    for (let i = 0; i < frames.length; i++) {
      if (signal?.aborted) throw new Error('Export cancelled.');
      if (encodeError) throw encodeError;

      const planned = frames[i];
      const { frameIdx, outputTimeSec, mapped } = planned;
      const seg = mapped.segment;

      if (seg.kind === 'intro') {
        renderChannelIntroFrame(
          ctx,
          settings.channelBranding,
          mapped.segmentProgress,
          width,
          height
        );
      } else if (seg.kind === 'chapter') {
        renderChapterCardFrame(
          ctx,
          seg.cardSubtitle ?? '',
          seg.cardTitle ?? '',
          mapped.segmentProgress,
          width,
          height
        );
      } else if (seg.kind === 'outro') {
        renderChannelOutroFrame(
          ctx,
          settings.channelBranding,
          mapped.segmentProgress,
          width,
          height
        );
      } else {
        const clipIdx = seg.clipIndex ?? 0;
        const clipMeta = clipMetadatas[clipIdx] ?? metadata;
        const fastDec = fastDecoders[clipIdx];

        let drawSource: CanvasImageSource | null = null;
        let srcWidth = clipMeta.width;
        let srcHeight = clipMeta.height;
        let frameToClose: VideoFrame | null = null;

        if (fastDec && !fastDec.failed && planned.clipRunIndex !== undefined) {
          const runs = runsByClip.get(clipIdx) ?? [];
          const sample = await getNextFastVideoSample(
            fastDec,
            planned.clipRunIndex,
            runs
          );
          if (sample) {
            srcWidth = sample.displayWidth || clipMeta.width;
            srcHeight = sample.displayHeight || clipMeta.height;
            if (sample.rotation === 0 && !sample.flip) {
              frameToClose = sample.toVideoFrame();
              drawSource = frameToClose;
            } else {
              if (
                !rotCanvas ||
                rotCanvas.width !== srcWidth ||
                rotCanvas.height !== srcHeight
              ) {
                rotCanvas = document.createElement('canvas');
                rotCanvas.width = srcWidth;
                rotCanvas.height = srcHeight;
                rotCtx = rotCanvas.getContext('2d', { alpha: false });
              }
              if (rotCtx && rotCanvas) {
                sample.draw(rotCtx, 0, 0, srcWidth, srcHeight);
                drawSource = rotCanvas;
              }
            }
          }
        }

        // Seamless automatic fallback to HTMLVideoElement if fast decoder unavailable or failed mid-stream
        if (!drawSource) {
          let vid = fallbackVideos.get(clipIdx);
          if (!vid) {
            vid = await loadFallbackVideoElement(
              videoUrls[clipIdx] ?? videoUrls[0]
            );
            fallbackVideos.set(clipIdx, vid);
          }
          await seekVideoElement(vid, mapped.sourceTime);
          drawSource = vid;
          srcWidth = clipMeta.width;
          srcHeight = clipMeta.height;
        }

        try {
          const useSmartReframe =
            clipIdx === 0 &&
            edl.aspectRatio !== 'original' &&
            (edl.reframeTrack?.length ?? 0) > 0;
          const baseFocus = useSmartReframe
            ? evaluateReframeAtSourceTime(edl.reframeTrack, mapped.sourceTime)
            : { focusX: 0.5, focusY: 0.5 };

          const camera = evaluateFocalZoomAtTime(
            settings?.zoomTargets,
            edl.zoomCues,
            outputTimeSec,
            baseFocus
          );

          if (settings?.screenStudio?.enabled) {
            drawScreenStudioFrame(
              ctx,
              drawSource,
              srcWidth,
              srcHeight,
              width,
              height,
              settings.screenStudio,
              camera.zoom,
              camera.focusX,
              camera.focusY,
              colorFilter
            );
          } else {
            if (colorFilter !== 'none') ctx.filter = colorFilter;
            drawCompositedFrame(
              ctx,
              drawSource,
              srcWidth,
              srcHeight,
              width,
              height,
              camera.zoom,
              camera.focusX,
              camera.focusY
            );
            if (colorFilter !== 'none') ctx.filter = 'none';
          }
        } finally {
          frameToClose?.close();
        }

        // Seek any active video B-Roll cue before compositing
        const activeVideoBRoll = (edl.brollCues ?? []).find(
          (c) =>
            c.assetKind === 'video' &&
            outputTimeSec >= c.outputStart &&
            outputTimeSec <= c.outputEnd
        );
        if (activeVideoBRoll) {
          const bvid = brollVideos.get(activeVideoBRoll.assetId);
          if (bvid && bvid.duration > 0) {
            const localT =
              (outputTimeSec - activeVideoBRoll.outputStart) % bvid.duration;
            await seekVideoElement(bvid, localT);
          }
        }

        renderBRollOverlay(
          ctx,
          edl.brollCues,
          settings?.brollEnabled ?? true,
          outputTimeSec,
          width,
          height,
          (assetId) => brollVideos.get(assetId) ?? null
        );

        renderVisualEffectsAndTransitions(
          ctx,
          settings?.colorGrade ?? 'natural',
          edl.transitions ?? [],
          settings?.transitionsEnabled ?? true,
          outputTimeSec,
          width,
          height
        );

        renderMotionGraphics(
          ctx,
          edl.motionGraphics ?? [],
          settings?.motionGraphicsEnabled ?? true,
          settings?.progressBarEnabled ?? true,
          outputTimeSec,
          edl.outputDurationSec,
          width,
          height
        );

        renderBrandWatermark(ctx, settings.channelBranding, width, height);

        if (settings?.captionsEnabled !== false) {
          renderAnimatedCaptions(
            ctx,
            edl.captions,
            edl.captionStyle,
            outputTimeSec,
            width,
            height,
            settings?.captionScale ?? 1.0,
            settings?.captionPosition ?? 'lower'
          );
        }
      }

      const timestampUs = Math.round(outputTimeSec * 1_000_000);
      const videoFrame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      const keyFrame = frameIdx % (fps * 2) === 0;
      videoEncoder.encode(videoFrame, { keyFrame });
      videoFrame.close();

      while (videoEncoder.encodeQueueSize > 24) {
        await new Promise((r) => setTimeout(r, 1));
      }

      const nowMs = performance.now();
      if (nowMs - lastProgressWallMs >= 150 || i === frames.length - 1) {
        lastProgressWallMs = nowMs;
        const elapsedSec = Math.max(0.05, (nowMs - startWallMs) / 1000);
        onProgress?.({
          phase: 'encoding',
          percent: Math.round(((i + 1) / totalFrames) * 95),
          currentFrame: i + 1,
          totalFrames,
          fpsSpeed: Math.round((i + 1) / elapsedSec),
        });
      }
    }

    onProgress?.({
      phase: 'muxing',
      percent: 97,
      currentFrame: totalFrames,
      totalFrames,
      fpsSpeed: 0,
    });

    await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
    muxer.finalize();

    onProgress?.({
      phase: 'done',
      percent: 100,
      currentFrame: totalFrames,
      totalFrames,
      fpsSpeed: 0,
    });

    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    for (const dec of fastDecoders) {
      if (!dec) continue;
      try {
        dec.lastSample?.close();
      } catch {
        // ignore
      }
      if (dec.activeIterator) {
        try {
          await dec.activeIterator.return();
        } catch {
          // ignore
        }
      }
      try {
        dec.input.dispose();
      } catch {
        // ignore
      }
    }
    try {
      videoEncoder.close();
    } catch {
      // ignore
    }
    try {
      audioEncoder.close();
    } catch {
      // ignore
    }
    fallbackVideos.forEach((v) => {
      v.removeAttribute('src');
      v.load();
    });
    brollVideos.forEach((v) => {
      v.removeAttribute('src');
      v.load();
    });
  }
}
