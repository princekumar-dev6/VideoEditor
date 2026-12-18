import type { MotionGraphicCue } from '../types/edl';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
}

/**
 * Renders procedural motion graphics (Hook Title Cards, Stat/Key-Point Callouts,
 * and a sleek top Retention Progress Bar) identically in Preview and MP4 Export.
 */
export function renderMotionGraphics(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cues: MotionGraphicCue[],
  motionGraphicsEnabled: boolean,
  progressBarEnabled: boolean,
  outputTimeSec: number,
  totalDurationSec: number,
  width: number,
  height: number
): void {
  const isVertical = height > width;
  const baseSide = Math.min(width, height);

  // 1. Sleek Top Retention Progress Bar
  if (progressBarEnabled && totalDurationSec > 0) {
    const progress = Math.max(0, Math.min(1, outputTimeSec / totalDurationSec));
    const barH = Math.max(4, Math.round(height * 0.006));
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(0, 0, width, barH);

    const grad = ctx.createLinearGradient(0, 0, width, 0);
    grad.addColorStop(0, '#8b5cf6');
    grad.addColorStop(0.6, '#d946ef');
    grad.addColorStop(1, '#38bdf8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width * progress, barH);
    ctx.restore();
  }

  if (!motionGraphicsEnabled || cues.length === 0) return;

  // 2. Active Motion Graphic Cues
  for (const cue of cues) {
    if (outputTimeSec < cue.outputStart || outputTimeSec > cue.outputEnd) {
      continue;
    }

    const dur = Math.max(0.4, cue.outputEnd - cue.outputStart);
    const elapsed = outputTimeSec - cue.outputStart;
    const remaining = cue.outputEnd - outputTimeSec;

    const enterT = easeOutCubic(Math.min(1, elapsed / Math.min(0.28, dur * 0.3)));
    const exitT = easeOutCubic(Math.min(1, remaining / Math.min(0.24, dur * 0.25)));
    const alpha = Math.min(enterT, exitT);

    ctx.save();
    ctx.globalAlpha = alpha;

    if (cue.type === 'hook-title') {
      const fontSize = Math.round(baseSide * (isVertical ? 0.052 : 0.044));
      const padX = fontSize * 0.85;
      const padY = fontSize * 0.45;
      const titleText = cue.title.toUpperCase();

      ctx.font = `800 ${fontSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const maxCardW = width * 0.84;
      let textW = ctx.measureText(titleText).width;
      let activeSize = fontSize;
      if (textW + padX * 2 > maxCardW && textW > 0) {
        activeSize = Math.max(
          16,
          Math.floor(fontSize * ((maxCardW - padX * 2) / textW))
        );
        ctx.font = `800 ${activeSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        textW = ctx.measureText(titleText).width;
      }

      const cardW = textW + padX * 2;
      const cardH = activeSize * 1.45 + padY * 1.3;
      const targetY = Math.round(height * (isVertical ? 0.14 : 0.1));
      const slideY = (1 - enterT) * -28;
      const cardX = (width - cardW) / 2;
      const cardY = targetY + slideY;

      // Glassmorphic backdrop
      ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 24;
      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, activeSize * 0.45);
      ctx.fill();

      // Subtle border
      ctx.shadowBlur = 0;
      ctx.lineWidth = Math.max(2, activeSize * 0.05);
      ctx.strokeStyle = cue.accentColor;
      ctx.stroke();

      // Accent pill bar on left
      ctx.fillStyle = cue.accentColor;
      drawRoundedRect(
        ctx,
        cardX + padX * 0.35,
        cardY + cardH * 0.22,
        Math.max(4, activeSize * 0.12),
        cardH * 0.56,
        4
      );
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(titleText, width / 2 + activeSize * 0.08, cardY + cardH / 2);
    } else if (cue.type === 'stat-callout') {
      const titleSize = Math.round(baseSide * (isVertical ? 0.064 : 0.052));
      const subSize = Math.round(titleSize * 0.38);

      ctx.font = `900 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const titleW = ctx.measureText(cue.title).width;
      ctx.font = `600 ${subSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const subW = cue.subtitle ? ctx.measureText(cue.subtitle).width : 0;

      const padX = titleSize * 0.65;
      const padY = titleSize * 0.36;
      const cardW = Math.max(titleW, subW) + padX * 2;
      const cardH = titleSize + (cue.subtitle ? subSize * 1.45 : 0) + padY * 2;

      const anchorX = isVertical
        ? width / 2
        : width - cardW / 2 - Math.round(width * 0.05);
      const anchorY = Math.round(height * (isVertical ? 0.19 : 0.16));
      const popScale = 0.82 + 0.18 * enterT;

      ctx.translate(anchorX, anchorY);
      ctx.scale(popScale, popScale);

      // Dark glass badge with accent glow
      ctx.fillStyle = 'rgba(9, 9, 11, 0.84)';
      ctx.shadowColor = cue.accentColor;
      ctx.shadowBlur = 20;
      drawRoundedRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, titleSize * 0.35);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = Math.max(2, titleSize * 0.055);
      ctx.strokeStyle = cue.accentColor;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillStyle = cue.accentColor;
      ctx.fillText(
        cue.title,
        0,
        cue.subtitle ? -subSize * 0.65 : 0
      );

      if (cue.subtitle) {
        ctx.font = `600 ${subSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillStyle = '#e4e4e7';
        ctx.fillText(cue.subtitle.toUpperCase(), 0, titleSize * 0.48);
      }
    } else if (cue.type === 'lower-third') {
      const titleSize = Math.round(baseSide * (isVertical ? 0.042 : 0.036));
      const subSize = Math.round(titleSize * 0.52);

      ctx.font = `800 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const titleW = ctx.measureText(cue.title).width;
      ctx.font = `700 ${subSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const subW = cue.subtitle ? ctx.measureText(cue.subtitle.toUpperCase()).width : 0;

      const padX = titleSize * 0.7;
      const padY = titleSize * 0.35;
      const barW = Math.max(5, titleSize * 0.16);
      const cardW = Math.min(width * 0.78, Math.max(titleW, subW) + padX * 2 + barW);
      const cardH = titleSize + subSize * 1.35 + padY * 2;

      const targetX = Math.round(width * 0.045);
      const slideX = (1 - enterT) * -60;
      const cardX = targetX + slideX;
      const cardY = Math.round(height * (isVertical ? 0.24 : 0.14));

      // Sleek left-anchored glass card
      ctx.fillStyle = 'rgba(9, 9, 11, 0.84)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 22;
      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, titleSize * 0.3);
      ctx.fill();

      // Glowing left accent stripe
      ctx.shadowColor = cue.accentColor;
      ctx.shadowBlur = 14;
      ctx.fillStyle = cue.accentColor;
      drawRoundedRect(ctx, cardX + padX * 0.35, cardY + padY * 0.65, barW, cardH - padY * 1.3, 4);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const textX = cardX + padX * 0.75 + barW;

      if (cue.subtitle) {
        ctx.font = `700 ${subSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillStyle = cue.accentColor;
        ctx.fillText(cue.subtitle.toUpperCase(), textX, cardY + padY * 0.8);
      }

      ctx.font = `800 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(cue.title, textX, cardY + padY * 0.95 + subSize * 1.15);
    }

    ctx.restore();
  }
}
