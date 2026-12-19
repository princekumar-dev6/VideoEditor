import type {
  AspectRatioOption,
  EditDecisionList,
  SpeechSegment,
} from '../types/edl';

export interface TimelinePoint {
  segmentIndex: number;
  segment: SpeechSegment;
  sourceTime: number;
  segmentProgress: number;
}

/**
 * Maps an edited output timestamp (seconds) to the corresponding source video timestamp
 * using O(log N) binary search for fast 60fps playback & long-video export.
 */
export function mapOutputTimeToSource(
  edl: EditDecisionList,
  outputTimeSec: number
): TimelinePoint | null {
  const { segments } = edl;
  const count = segments.length;
  if (count === 0) return null;

  const clamped = Math.max(0, Math.min(outputTimeSec, edl.outputDurationSec));

  let lo = 0;
  let hi = count - 1;
  let matchedIdx = count - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (clamped < seg.outputStart) {
      hi = mid - 1;
    } else if (clamped >= seg.outputEnd && mid < count - 1) {
      lo = mid + 1;
    } else {
      matchedIdx = mid;
      break;
    }
  }

  const seg = segments[matchedIdx];
  const offset = Math.max(0, clamped - seg.outputStart);
  const duration = Math.max(0.001, seg.outputEnd - seg.outputStart);
  return {
    segmentIndex: matchedIdx,
    segment: seg,
    sourceTime: Math.min(seg.sourceEnd, seg.sourceStart + offset),
    segmentProgress: Math.min(1, offset / duration),
  };
}

/**
 * Computes output canvas dimensions (even numbers for H.264 WebCodecs compatibility).
 */
export function computeOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  aspectRatio: AspectRatioOption,
  maxDimension = 1080
): { width: number; height: number } {
  let targetW = sourceWidth;
  let targetH = sourceHeight;

  if (aspectRatio === '9:16') {
    targetW = 1080;
    targetH = 1920;
  } else if (aspectRatio === '1:1') {
    targetW = 1080;
    targetH = 1080;
  } else if (aspectRatio === '16:9') {
    targetW = 1920;
    targetH = 1080;
  } else {
    // Original: cap shortest side to 1080p for fast browser export
    const minSide = Math.min(sourceWidth, sourceHeight);
    if (minSide > maxDimension) {
      const scale = maxDimension / minSide;
      targetW = sourceWidth * scale;
      targetH = sourceHeight * scale;
    }
  }

  // H.264 requires even dimensions
  return {
    width: Math.max(2, Math.floor(targetW / 2) * 2),
    height: Math.max(2, Math.floor(targetH / 2) * 2),
  };
}

/**
 * Computes clamped cover-crop draw coordinates that keep (focusX, focusY)
 * centered inside the target canvas without ever exposing black edges.
 */
export function computeFocusCropRect(
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  zoom = 1.0,
  focusX = 0.5,
  focusY = 0.5
): { dx: number; dy: number; drawW: number; drawH: number } {
  const srcAspect = sourceWidth / Math.max(1, sourceHeight);
  const dstAspect = canvasWidth / Math.max(1, canvasHeight);

  let drawW: number;
  let drawH: number;

  if (srcAspect > dstAspect) {
    drawH = canvasHeight * zoom;
    drawW = drawH * srcAspect;
  } else {
    drawW = canvasWidth * zoom;
    drawH = drawW / srcAspect;
  }

  // Place focal point at canvas center, then clamp so image fully covers canvas
  const idealDx = canvasWidth / 2 - focusX * drawW;
  const idealDy = canvasHeight / 2 - focusY * drawH;

  const minDx = canvasWidth - drawW;
  const minDy = canvasHeight - drawH;

  const dx = Math.min(0, Math.max(minDx, idealDx));
  const dy = Math.min(0, Math.max(minDy, idealDy));

  return { dx, dy, drawW, drawH };
}

/**
 * Draws a video frame onto a 2D canvas with focus-tracked cover scaling and smooth punch-in zoom.
 */
export function drawCompositedFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  zoom = 1.0,
  focusX = 0.5,
  focusY = 0.5
): void {
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  const { dx, dy, drawW, drawH } = computeFocusCropRect(
    sourceWidth,
    sourceHeight,
    canvasWidth,
    canvasHeight,
    zoom,
    focusX,
    focusY
  );

  ctx.drawImage(source, dx, dy, drawW, drawH);
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
