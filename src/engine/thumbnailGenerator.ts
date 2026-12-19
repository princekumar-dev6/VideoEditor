import type { ChannelBranding, TranscriptData } from '../types/edl';
import { computeFocusCropRect } from './edlUtils';
import { getBrandLogoImage } from './brandKitStore';

export type ThumbnailTemplate =
  | 'bold-impact'
  | 'neon-glow'
  | 'cinematic-split'
  | 'minimal-clean';

export type ThumbnailFormat = '16:9' | '9:16';

export interface ThumbnailFrameCandidate {
  id: string;
  sourceTime: number;
  sharpnessScore: number;
  dataUrl: string;
}

export const THUMBNAIL_TEMPLATES: Array<{
  id: ThumbnailTemplate;
  label: string;
}> = [
  { id: 'bold-impact', label: 'Bold Impact (CTR)' },
  { id: 'neon-glow', label: 'Neon Glow' },
  { id: 'cinematic-split', label: 'Cinematic Editorial' },
  { id: 'minimal-clean', label: 'Minimal Tech' },
];

/**
 * Scores a frame's visual sharpness & exposure quality using Laplacian edge variance.
 * Rejects blurry, blinking, or pure-black frames cleanly.
 */
export function scoreFrameSharpness(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) return 0;

  const luma = new Float32Array(width * height);
  let lumaSum = 0;
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const y = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    luma[i] = y;
    lumaSum += y;
  }

  const avgLuma = lumaSum / (width * height);
  // Penalize nearly black or blown-out white frames
  if (avgLuma < 14 || avgLuma > 242) return 0;

  // Discrete Laplacian RMS edge energy over interior pixels
  let lapSqSum = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x;
      const lap =
        luma[i - 1] +
        luma[i + 1] +
        luma[i - width] +
        luma[i + width] -
        4 * luma[i];
      lapSqSum += lap * lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const rmsEdge = Math.sqrt(lapSqSum / count);
  const exposureBonus = avgLuma >= 45 && avgLuma <= 200 ? 1.15 : 0.85;
  return Math.min(100, Math.round(rmsEdge * 0.65 * exposureBonus));
}

/**
 * Auto-suggests 3 short, high-CTR thumbnail headlines from the transcript.
 */
export function suggestThumbnailHeadlines(
  transcript: TranscriptData | null,
  fallbackTitle: string
): string[] {
  const suggestions: string[] = [];

  if (transcript && transcript.words.length >= 4) {
    const firstHook = transcript.words
      .slice(0, 5)
      .map((w) => w.text.replace(/[.,;]+$/, ''))
      .join(' ')
      .trim();
    if (firstHook.length >= 4) suggestions.push(firstHook.toUpperCase());

    // Find a phrase containing a number or strong emphasis word
    for (let i = 0; i < transcript.words.length; i++) {
      if (/\d/.test(transcript.words[i].text)) {
        const start = Math.max(0, i - 1);
        const slice = transcript.words
          .slice(start, start + 4)
          .map((w) => w.text.replace(/[.,;]+$/, ''))
          .join(' ')
          .trim();
        if (slice.length >= 4 && !suggestions.includes(slice.toUpperCase())) {
          suggestions.push(slice.toUpperCase());
          break;
        }
      }
    }
  }

  const cleanFile = fallbackTitle
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim()
    .slice(0, 28)
    .toUpperCase();
  if (cleanFile && !suggestions.includes(cleanFile)) {
    suggestions.push(cleanFile);
  }

  if (suggestions.length < 3) {
    suggestions.push('WATCH THIS BEFORE YOU START');
  }
  return suggestions.slice(0, 3);
}

/**
 * Samples 10 frames across the video, ranks them by Laplacian sharpness,
 * and returns the top 4 sharpest high-energy frames as high-res PNG data URLs.
 */
export async function extractTopThumbnailFrames(
  videoUrl: string,
  durationSec: number,
  topN = 4
): Promise<ThumbnailFrameCandidate[]> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Could not load video for thumbnails.'));
  });

  const scoreW = 240;
  const scoreH = 135;
  const scoreCanvas = document.createElement('canvas');
  scoreCanvas.width = scoreW;
  scoreCanvas.height = scoreH;
  const scoreCtx = scoreCanvas.getContext('2d', { willReadFrequently: true });

  const capCanvas = document.createElement('canvas');
  capCanvas.width = Math.min(1280, video.videoWidth || 1280);
  capCanvas.height = Math.min(720, video.videoHeight || 720);
  const capCtx = capCanvas.getContext('2d');

  if (!scoreCtx || !capCtx) return [];

  const sampleCount = 10;
  const scored: ThumbnailFrameCandidate[] = [];

  try {
    for (let i = 0; i < sampleCount; i++) {
      const t =
        0.4 + (i / (sampleCount - 1)) * Math.max(0.5, durationSec - 1.0);
      await new Promise<void>((resolve) => {
        video.addEventListener('seeked', () => resolve(), { once: true });
        video.currentTime = Math.min(durationSec - 0.1, t);
      });

      scoreCtx.drawImage(video, 0, 0, scoreW, scoreH);
      const data = scoreCtx.getImageData(0, 0, scoreW, scoreH).data;
      const sharpnessScore = scoreFrameSharpness(data, scoreW, scoreH);

      capCtx.drawImage(video, 0, 0, capCanvas.width, capCanvas.height);
      scored.push({
        id: `thumb-${i}`,
        sourceTime: Math.round(t * 10) / 10,
        sharpnessScore,
        dataUrl: capCanvas.toDataURL('image/jpeg', 0.92),
      });
    }
  } finally {
    video.removeAttribute('src');
    video.load();
  }

  return scored
    .sort((a, b) => b.sharpnessScore - a.sharpnessScore)
    .slice(0, topN);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapHeadline(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let curr = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${curr} ${words[i]}`;
    if (ctx.measureText(next).width <= maxW) {
      curr = next;
    } else {
      lines.push(curr);
      curr = words[i];
    }
  }
  lines.push(curr);
  return lines.slice(0, 3);
}

export interface ThumbnailRenderOptions {
  frameImage: HTMLImageElement;
  headline: string;
  badgeText: string;
  template: ThumbnailTemplate;
  format: ThumbnailFormat;
  branding: ChannelBranding;
}

/**
 * Renders a studio high-CTR YouTube (1280x720) or Reels/Shorts (1080x1920) thumbnail onto a canvas.
 */
export function renderThumbnailToCanvas(
  canvas: HTMLCanvasElement,
  opts: ThumbnailRenderOptions
): void {
  const width = opts.format === '16:9' ? 1280 : 1080;
  const height = opts.format === '16:9' ? 720 : 1920;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const primary = opts.branding.primaryColor || '#8b5cf6';
  const accent = opts.branding.accentColor || '#f43f8e';
  const isVertical = opts.format === '9:16';

  // 1. Vibrant color-popped base frame
  ctx.save();
  ctx.filter =
    opts.template === 'cinematic-split'
      ? 'contrast(1.16) saturate(1.12) brightness(0.92)'
      : 'contrast(1.14) saturate(1.26) brightness(1.04)';
  const crop = computeFocusCropRect(
    opts.frameImage.naturalWidth || 1280,
    opts.frameImage.naturalHeight || 720,
    width,
    height,
    1.04
  );
  ctx.drawImage(opts.frameImage, crop.dx, crop.dy, crop.drawW, crop.drawH);
  ctx.filter = 'none';
  ctx.restore();

  // 2. High-contrast readability gradient overlay
  ctx.save();
  const grad = isVertical
    ? ctx.createLinearGradient(0, height * 0.35, 0, height)
    : ctx.createLinearGradient(0, 0, width * 0.85, 0);
  if (opts.template === 'bold-impact') {
    grad.addColorStop(0, 'rgba(9, 9, 15, 0.86)');
    grad.addColorStop(0.55, 'rgba(9, 9, 15, 0.45)');
    grad.addColorStop(1, 'rgba(9, 9, 15, 0.08)');
  } else if (opts.template === 'neon-glow') {
    grad.addColorStop(0, 'rgba(8, 8, 24, 0.88)');
    grad.addColorStop(0.6, 'rgba(20, 10, 42, 0.48)');
    grad.addColorStop(1, 'rgba(8, 8, 24, 0.15)');
  } else {
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
    grad.addColorStop(0.65, 'rgba(0, 0, 0, 0.35)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.05)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // 3. Optional top sticker badge ("FREE", "NEW", "2026")
  const marginX = Math.round(width * 0.065);
  const baseHeadlineY = isVertical ? Math.round(height * 0.62) : Math.round(height * 0.42);
  const badgeText = opts.badgeText.trim().toUpperCase();

  if (badgeText) {
    const bFont = Math.round(width * (isVertical ? 0.036 : 0.028));
    ctx.save();
    ctx.font = `900 ${bFont}px "Inter", sans-serif`;
    const bw = ctx.measureText(badgeText).width + bFont * 1.6;
    const bh = bFont * 1.85;
    const bx = isVertical ? (width - bw) / 2 : marginX;
    const by = baseHeadlineY - bh - Math.round(height * 0.05);

    const bGrad = ctx.createLinearGradient(bx, by, bx + bw, by);
    bGrad.addColorStop(0, primary);
    bGrad.addColorStop(1, accent);
    ctx.fillStyle = bGrad;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 24;
    drawRoundedRect(ctx, bx, by, bw, bh, 14);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 1);
    ctx.restore();
  }

  // 4. Massive high-CTR Headline
  const headline = (opts.headline || 'WATCH THIS').trim().toUpperCase();
  const fontSize = Math.round(width * (isVertical ? 0.088 : 0.078));
  const maxTextW = isVertical ? width * 0.86 : width * 0.58;

  ctx.save();
  ctx.font = `900 ${fontSize}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
  const lines = wrapHeadline(ctx, headline, maxTextW);
  const lineH = fontSize * 1.12;
  ctx.textAlign = isVertical ? 'center' : 'left';
  ctx.textBaseline = 'top';
  const textX = isVertical ? width / 2 : marginX;

  lines.forEach((line, idx) => {
    const y = baseHeadlineY + idx * lineH;
    const isHighlightLine = idx === lines.length - 1 && lines.length > 1;

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(8, fontSize * 0.14);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowColor =
      opts.template === 'neon-glow' && isHighlightLine
        ? '#38bdf8'
        : 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = opts.template === 'neon-glow' && isHighlightLine ? 30 : 20;
    ctx.strokeText(line, textX, y);

    ctx.shadowBlur = 0;
    if (isHighlightLine) {
      ctx.fillStyle =
        opts.template === 'neon-glow'
          ? '#38bdf8'
          : opts.template === 'bold-impact'
            ? '#facc15'
            : accent;
    } else {
      ctx.fillStyle = '#ffffff';
    }
    ctx.fillText(line, textX, y);
  });
  ctx.restore();

  // 5. Optional Brand Logo badge in top-right corner
  const logoImg = getBrandLogoImage(opts.branding.logoDataUrl);
  if (logoImg) {
    const logoSize = Math.round(Math.min(width, height) * 0.11);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 18;
    ctx.drawImage(
      logoImg,
      width - logoSize - Math.round(width * 0.04),
      Math.round(height * 0.05),
      logoSize,
      logoSize
    );
    ctx.restore();
  }
}
