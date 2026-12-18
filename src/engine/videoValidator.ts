import type { BrowserCapabilities, VideoMetadata } from '../types/edl';

export const MAX_VIDEO_DURATION_SEC = 1800; // 30 minutes (processed in smooth 60s chunks)
export const MAX_VIDEO_FILE_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB safety cap
export const ACCEPTED_VIDEO_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
];

export class VideoValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VideoValidationError';
  }
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  const hasWebCodecs =
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoDecoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined';

  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const hasOPFS =
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function';
  const hasOffscreenCanvas = typeof OffscreenCanvas !== 'undefined';

  return {
    hasWebCodecs,
    hasWebGPU,
    hasOPFS,
    hasOffscreenCanvas,
  };
}

export function validateVideoFileBasic(file: File): void {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const validExt = ['mp4', 'mov', 'webm', 'mkv', 'm4v'].includes(ext);
  const validMime =
    file.type === '' ||
    file.type.startsWith('video/') ||
    ACCEPTED_VIDEO_TYPES.includes(file.type);

  if (!validMime && !validExt) {
    throw new VideoValidationError(
      'Unsupported file format. Please drop an MP4, MOV, or WebM video.'
    );
  }

  if (file.size === 0) {
    throw new VideoValidationError('The selected file appears to be empty.');
  }

  if (file.size > MAX_VIDEO_FILE_BYTES) {
    throw new VideoValidationError(
      'Video file is larger than 4 GB. Please use a file under 30 minutes.'
    );
  }
}

export function inspectVideoMetadata(file: File): Promise<VideoMetadata> {
  validateVideoFileBasic(file);

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
    };

    video.onloadedmetadata = () => {
      const durationSec = video.duration;
      const width = video.videoWidth;
      const height = video.videoHeight;
      cleanup();

      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        reject(
          new VideoValidationError(
            'Could not read video duration. The file may be corrupted.'
          )
        );
        return;
      }

      if (durationSec > MAX_VIDEO_DURATION_SEC + 1) {
        const mins = Math.floor(durationSec / 60);
        const secs = Math.round(durationSec % 60);
        reject(
          new VideoValidationError(
            `This video is ${mins}m ${secs}s long. AutoCut supports videos up to 30 minutes (1800s) processed in smooth parts.`
          )
        );
        return;
      }

      if (width === 0 || height === 0) {
        reject(
          new VideoValidationError(
            'No video track detected. Please upload a video file with visual frames.'
          )
        );
        return;
      }

      resolve({
        id: `${file.name}-${file.size}-${file.lastModified}`,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
        durationSec,
        width,
        height,
        estimatedFps: 30,
      });
    };

    video.onerror = () => {
      cleanup();
      reject(
        new VideoValidationError(
          'Your browser could not decode this video format. Try MP4 (H.264) or WebM.'
        )
      );
    };

    video.src = url;
  });
}
