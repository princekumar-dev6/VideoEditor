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
import { evaluateZoomAtTime } from './aiDirector';
import { renderAnimatedCaptions } from './captionRenderer';
import { renderMotionGraphics } from './motionGraphics';
import {
  getCanvasColorFilter,
  renderVisualEffectsAndTransitions,
} from './visualEffects';
import { evaluateReframeAtSourceTime } from './smartReframe';

export interface ExportMp4Options {
  videoUrl: string;
  metadata: VideoMetadata;
  edl: EditDecisionList;
  editedPcm: Float32Array;
  sampleRate: number;
  fps?: number;
  maxDimension?: 1080 | 720;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

function seekVideoElement(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const safeTime = Math.max(0, Math.min(timeSec, Math.max(0, video.duration - 0.01)));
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

/**
 * Hardware-accelerated in-browser MP4 export using WebCodecs + mp4-muxer.
 * Uses bounded encoder backpressure and closes every VideoFrame immediately
 * so 5-minute 1080p exports stay within low browser memory bounds.
 */
export async function exportEditedMp4(options: ExportMp4Options): Promise<Blob> {
  const {
    videoUrl,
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

  // Prepare offscreen video element for frame extraction
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Could not load video for export.'));
  });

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
    video: {
      codec: 'avc',
      width,
      height,
    },
    audio: {
      codec: 'aac',
      numberOfChannels: 1,
      sampleRate,
    },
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
    // 1. Encode cleaned & spliced audio in 1024-sample AAC frames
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

    // 2. Encode video frames along the EDL timeline
    const frameDurationUs = Math.round(1_000_000 / fps);

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) throw new Error('Export cancelled.');
      if (encodeError) throw encodeError;

      const outputTimeSec = frameIdx / fps;
      const mapped = mapOutputTimeToSource(edl, outputTimeSec);
      if (!mapped) break;

      await seekVideoElement(video, mapped.sourceTime);

      const zoom =
        edl.zoomCues.length > 0
          ? evaluateZoomAtTime(edl.zoomCues, outputTimeSec)
          : 1.0;

      const settings = edl.directorSettings;
      const useSmartReframe =
        edl.aspectRatio !== 'original' && (edl.reframeTrack?.length ?? 0) > 0;
      const focus = useSmartReframe
        ? evaluateReframeAtSourceTime(edl.reframeTrack, mapped.sourceTime)
        : { focusX: 0.5, focusY: 0.5 };

      ctx.filter = getCanvasColorFilter(settings?.colorGrade ?? 'natural');
      drawCompositedFrame(
        ctx,
        video,
        metadata.width,
        metadata.height,
        width,
        height,
        zoom,
        focus.focusX,
        focus.focusY
      );
      ctx.filter = 'none';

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

      const timestampUs = Math.round(outputTimeSec * 1_000_000);
      const videoFrame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      const keyFrame = frameIdx % (fps * 2) === 0;
      videoEncoder.encode(videoFrame, { keyFrame });
      videoFrame.close();

      // Bounded backpressure keeps GPU/RAM flat on 5-min 1080p exports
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
    video.removeAttribute('src');
    video.load();
  }
}
