import type { ColorGradePreset, TransitionCue } from '../types/edl';

export const COLOR_GRADE_PRESETS: Array<{
  id: ColorGradePreset;
  label: string;
}> = [
  { id: 'natural', label: 'Natural' },
  { id: 'crisp', label: 'Crisp' },
  { id: 'warm', label: 'Warm' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'vibrant', label: 'Vibrant' },
];

export function getCanvasColorFilter(preset: ColorGradePreset): string {
  switch (preset) {
    case 'crisp':
      return 'contrast(1.07) saturate(1.08) brightness(1.02)';
    case 'warm':
      return 'contrast(1.04) saturate(1.1) sepia(0.11) brightness(1.03)';
    case 'cinematic':
      return 'contrast(1.12) saturate(0.92) brightness(0.97)';
    case 'vibrant':
      return 'contrast(1.09) saturate(1.22) brightness(1.03)';
    case 'natural':
    default:
      return 'none';
  }
}

/**
 * Renders subtle color-grade atmospheric overlays (vignette) and smooth cut transitions
 * (warm light-leak or crisp flash-fade) onto the composited frame.
 */
export function renderVisualEffectsAndTransitions(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  colorGrade: ColorGradePreset,
  transitions: TransitionCue[],
  transitionsEnabled: boolean,
  outputTimeSec: number,
  width: number,
  height: number
): void {
  // 1. Subtle atmospheric vignette for Cinematic & Warm looks
  if (colorGrade === 'cinematic' || colorGrade === 'warm') {
    ctx.save();
    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.35,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.78
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(
      1,
      colorGrade === 'cinematic'
        ? 'rgba(4, 10, 22, 0.38)'
        : 'rgba(28, 14, 4, 0.22)'
    );
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // 2. Smooth cut transitions (light-leak / flash-fade)
  if (!transitionsEnabled || transitions.length === 0) return;

  for (const tr of transitions) {
    const half = tr.durationSec / 2;
    const dist = Math.abs(outputTimeSec - tr.outputTime);
    if (dist <= half) {
      const intensity = Math.cos((dist / half) * (Math.PI / 2)); // 0 -> 1 -> 0
      ctx.save();
      if (tr.style === 'light-leak') {
        const leakGrad = ctx.createLinearGradient(0, 0, width, height);
        leakGrad.addColorStop(0, `rgba(251, 146, 60, ${intensity * 0.36})`);
        leakGrad.addColorStop(0.5, `rgba(232, 121, 249, ${intensity * 0.24})`);
        leakGrad.addColorStop(1, `rgba(56, 189, 248, ${intensity * 0.2})`);
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = leakGrad;
        ctx.fillRect(0, 0, width, height);
      } else {
        ctx.fillStyle = `rgba(255, 255, 255, ${intensity * 0.22})`;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
      break;
    }
  }
}
