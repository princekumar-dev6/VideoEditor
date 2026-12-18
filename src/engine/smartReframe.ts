import type { ReframeKeyframe } from '../types/edl';

/**
 * Fast YCbCr skin-tone + upper-frame salience estimator on a tiny RGBA frame (e.g., 160x90).
 * Runs in < 1ms per frame across all browsers with zero external model downloads.
 */
export function estimateSubjectCenterFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { focusX: number; focusY: number; confidence: number } {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return { focusX: 0.5, focusY: 0.45, confidence: 0 };
  }

  let weightedX = 0;
  let weightedY = 0;
  let totalWeight = 0;
  let skinPixels = 0;

  // Focus analysis on upper 78% of frame where talking-head faces live
  const maxY = Math.floor(height * 0.78);

  for (let y = 0; y < maxY; y += 2) {
    const verticalBias = y < height * 0.55 ? 1.25 : 0.85;
    for (let x = 0; x < width; x += 2) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      // Convert RGB -> YCbCr skin-tone locus (works across broad skin tones under normal lighting)
      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      const isSkin =
        yVal > 45 &&
        yVal < 235 &&
        cb >= 77 &&
        cb <= 127 &&
        cr >= 133 &&
        cr <= 173;

      if (isSkin) {
        skinPixels++;
        const w = verticalBias;
        weightedX += (x / width) * w;
        weightedY += (y / height) * w;
        totalWeight += w;
      }
    }
  }

  const sampledTotal = Math.max(1, Math.floor((maxY / 2) * (width / 2)));
  const skinRatio = skinPixels / sampledTotal;

  // Require at least ~1.2% skin pixels to trust subject localization
  if (totalWeight <= 0 || skinRatio < 0.012) {
    return { focusX: 0.5, focusY: 0.45, confidence: 0 };
  }

  const rawX = weightedX / totalWeight;
  const rawY = weightedY / totalWeight;

  return {
    focusX: Math.max(0.18, Math.min(0.82, Math.round(rawX * 1000) / 1000)),
    focusY: Math.max(0.25, Math.min(0.65, Math.round(rawY * 1000) / 1000)),
    confidence: Math.min(1, Math.round(skinRatio * 12 * 100) / 100),
  };
}

/**
 * Applies temporal deadband & exponential smoothing so the virtual camera
 * tracks the speaker cleanly without micro-jitter.
 */
export function smoothReframeTrack(
  rawTrack: ReframeKeyframe[],
  deadband = 0.035,
  alpha = 0.35
): ReframeKeyframe[] {
  if (rawTrack.length === 0) return [];

  const smoothed: ReframeKeyframe[] = [{ ...rawTrack[0] }];

  for (let i = 1; i < rawTrack.length; i++) {
    const prev = smoothed[i - 1];
    const curr = rawTrack[i];

    // If detection had low confidence, gently hold previous focus
    if (curr.confidence < 0.15) {
      smoothed.push({
        sourceTime: curr.sourceTime,
        focusX: prev.focusX,
        focusY: prev.focusY,
        confidence: curr.confidence,
      });
      continue;
    }

    const dx = curr.focusX - prev.focusX;
    const dy = curr.focusY - prev.focusY;

    const nextX =
      Math.abs(dx) < deadband ? prev.focusX : prev.focusX + dx * alpha;
    const nextY =
      Math.abs(dy) < deadband ? prev.focusY : prev.focusY + dy * alpha;

    smoothed.push({
      sourceTime: curr.sourceTime,
      focusX: Math.round(nextX * 1000) / 1000,
      focusY: Math.round(nextY * 1000) / 1000,
      confidence: curr.confidence,
    });
  }

  return smoothed;
}

/**
 * Interpolates smooth (focusX, focusY) at any raw source timestamp.
 */
export function evaluateReframeAtSourceTime(
  track: ReframeKeyframe[],
  sourceTimeSec: number
): { focusX: number; focusY: number } {
  if (!track || track.length === 0) {
    return { focusX: 0.5, focusY: 0.45 };
  }
  if (sourceTimeSec <= track[0].sourceTime) {
    return { focusX: track[0].focusX, focusY: track[0].focusY };
  }
  const last = track[track.length - 1];
  if (sourceTimeSec >= last.sourceTime) {
    return { focusX: last.focusX, focusY: last.focusY };
  }

  for (let i = 0; i < track.length - 1; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (sourceTimeSec >= a.sourceTime && sourceTimeSec <= b.sourceTime) {
      const span = Math.max(0.001, b.sourceTime - a.sourceTime);
      const t = (sourceTimeSec - a.sourceTime) / span;
      // Smoothstep interpolation
      const s = t * t * (3 - 2 * t);
      return {
        focusX: a.focusX + (b.focusX - a.focusX) * s,
        focusY: a.focusY + (b.focusY - a.focusY) * s,
      };
    }
  }

  return { focusX: 0.5, focusY: 0.45 };
}

interface NativeFaceDetector {
  detect: (
    image: CanvasImageSource
  ) => Promise<Array<{ boundingBox: { x: number; y: number; width: number; height: number } }>>;
}

function createNativeFaceDetector(): NativeFaceDetector | null {
  try {
    const ctor = (
      window as unknown as {
        FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetector;
      }
    ).FaceDetector;
    if (typeof ctor === 'function') {
      return new ctor({ fastMode: true, maxDetectedFaces: 1 });
    }
  } catch {
    // Not supported
  }
  return null;
}

/**
 * Samples up to 24 evenly spaced frames across the video to build a smooth
 * face/subject-tracking reframe track in ~1 second (works on 5-min videos).
 */
export async function analyzeVideoReframeTrack(
  videoUrl: string,
  durationSec: number
): Promise<ReframeKeyframe[]> {
  const sampleCount = Math.min(24, Math.max(4, Math.ceil(durationSec / 4)));
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Could not load video for reframing.'));
  });

  const sampleW = 160;
  const sampleH = 90;
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  const nativeDetector = createNativeFaceDetector();
  const rawTrack: ReframeKeyframe[] = [];

  try {
    for (let i = 0; i < sampleCount; i++) {
      const sourceTime =
        sampleCount === 1
          ? 0
          : (i / (sampleCount - 1)) * Math.max(0.1, durationSec - 0.15);

      await new Promise<void>((resolve) => {
        const onSeeked = () => resolve();
        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = sourceTime;
      });

      ctx.drawImage(video, 0, 0, sampleW, sampleH);

      let detected: { focusX: number; focusY: number; confidence: number } | null =
        null;

      if (nativeDetector) {
        try {
          const faces = await nativeDetector.detect(canvas);
          if (faces.length > 0) {
            const box = faces[0].boundingBox;
            const cx = (box.x + box.width / 2) / sampleW;
            const cy = (box.y + box.height / 2) / sampleH;
            detected = {
              focusX: Math.max(0.18, Math.min(0.82, Math.round(cx * 1000) / 1000)),
              focusY: Math.max(0.25, Math.min(0.65, Math.round(cy * 1000) / 1000)),
              confidence: 0.95,
            };
          }
        } catch {
          // Fall through to fast skin-salience estimator
        }
      }

      if (!detected) {
        const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
        detected = estimateSubjectCenterFromRgba(imgData.data, sampleW, sampleH);
      }

      rawTrack.push({
        sourceTime: Math.round(sourceTime * 100) / 100,
        focusX: detected.focusX,
        focusY: detected.focusY,
        confidence: detected.confidence,
      });
    }
  } finally {
    video.removeAttribute('src');
    video.load();
  }

  return smoothReframeTrack(rawTrack);
}
