import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type {
  EditDecisionList,
  ExportProgress,
  VideoMetadata,
} from '../types/edl';
import {
  computeOutputDimensions,
  drawCompositedFrame,
  mapOutputTimeToSource,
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

function seekVideoElement(
  video: HTMLVideoElement,
  timeSec: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const safeTime = Math.max(
      0,
      Math.min(timeSec, Math.max(0, video.duration - 0.01))
    );
    if (Math.abs(video.currentTime - safeTime) < 0.002 && video.readyState >= 2) {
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

  for (const codec of candidates) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-hardware',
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

  const totalFrames = Math.max(1, Math.ceil(edl.outputDurationSec * fps));

  // Preload Brand Kit logo & B-Roll images/videos
  await Promise.all([
    preloadBrandLogoImage(edl.directorSettings?.channelBranding?.logoDataUrl),
    preloadBRollImages(edl.brollCues ?? []),
  ]);

  const brollVideos = new Map<string, HTMLVideoElement>();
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

  // Load offscreen video elements for all merged clips
  const videos: HTMLVideoElement[] = [];
  for (const url of videoUrls) {
    const v = document.createElement('video');
    v.src = url;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => resolve();
      v.onerror = () => reject(new Error('Could not load video clip for export.'));
    });
    videos.push(v);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not initialize 2D compositing canvas.');
  }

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

  try {
    // 1. Encode mixed audio (cleaned voice + auto-ducked music + synced SFX)
    const chunkFrames = 1024;
    for (let offset = 0; offset < editedPcm.length; offset += chunkFrames) {
      if (signal?.aborted) throw new Error('Export cancelled.');
      if (encodeError) throw encodeError;

      const frameCount = Math.min(chunkFrames, editedPcm.length - offset);
      const slice = new Float32Array(frameCount);
      slice.set(editedPcm.subarray(offset, offset + frameCount));

      const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
      const audioData = new AudioData({
        format: 'f32',
        sampleRate,
        numberOfFrames: frameCount,
        numberOfChannels: 1,
        timestamp: timestampUs,
        data: slice,
      });

      audioEncoder.encode(audioData);
      audioData.close();

      while (audioEncoder.encodeQueueSize > 32) {
        await new Promise((r) => setTimeout(r, 2));
      }
    }

    // 2. Encode video frames (Channel Intro, Chapter Cards, Merged Video Clips)
    const frameDurationUs = Math.round(1_000_000 / fps);
    const settings = edl.directorSettings;

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) throw new Error('Export cancelled.');
      if (encodeError) throw encodeError;

      const outputTimeSec = frameIdx / fps;
      const mapped = mapOutputTimeToSource(edl, outputTimeSec);
      if (!mapped) break;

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
        const vid = videos[clipIdx] ?? videos[0];
        const clipMeta = clipMetadatas[clipIdx] ?? metadata;
        await seekVideoElement(vid, mapped.sourceTime);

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

        const colorFilter = getCanvasColorFilter(settings?.colorGrade ?? 'natural');

        if (settings?.screenStudio?.enabled) {
          drawScreenStudioFrame(
            ctx,
            vid,
            clipMeta.width,
            clipMeta.height,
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
            vid,
            clipMeta.width,
            clipMeta.height,
            width,
            height,
            camera.zoom,
            camera.focusX,
            camera.focusY
          );
          if (colorFilter !== 'none') ctx.filter = 'none';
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
            const localT = (outputTimeSec - activeVideoBRoll.outputStart) % bvid.duration;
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

      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 4));
      }

      if (frameIdx % 5 === 0 || frameIdx === totalFrames - 1) {
        const elapsedSec = Math.max(0.05, (performance.now() - startWallMs) / 1000);
        onProgress?.({
          phase: 'encoding',
          percent: Math.round(((frameIdx + 1) / totalFrames) * 95),
          currentFrame: frameIdx + 1,
          totalFrames,
          fpsSpeed: Math.round((frameIdx + 1) / elapsedSec),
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
    videos.forEach((v) => {
      v.removeAttribute('src');
      v.load();
    });
    brollVideos.forEach((v) => {
      v.removeAttribute('src');
      v.load();
    });
  }
}
