import type {
  CaptionPhrase,
  CaptionPosition,
  CaptionStyle,
} from '../types/edl';

/**
 * Finds the active CaptionPhrase at the given edited output timestamp.
 */
export function findActiveCaptionPhrase(
  captions: CaptionPhrase[],
  outputTimeSec: number
): CaptionPhrase | null {
  for (let i = 0; i < captions.length; i++) {
    const phrase = captions[i];
    if (outputTimeSec >= phrase.outputStart && outputTimeSec <= phrase.outputEnd) {
      return phrase;
    }
  }
  return null;
}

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

/**
 * Renders animated word-level captions onto a 2D canvas.
 * Shared by both PreviewPlayer (real-time) and WebCodecs MP4 Exporter (baked).
 */
export function renderAnimatedCaptions(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  captions: CaptionPhrase[],
  style: CaptionStyle,
  outputTimeSec: number,
  canvasWidth: number,
  canvasHeight: number,
  captionScale = 1.0,
  captionPosition: CaptionPosition = 'lower'
): void {
  if (style === 'none' || captions.length === 0) return;

  const phrase = findActiveCaptionPhrase(captions, outputTimeSec);
  if (!phrase || phrase.words.length === 0) return;

  const isVertical = canvasHeight > canvasWidth;
  const baseSide = Math.min(canvasWidth, canvasHeight);
  const clampedScale = Math.max(0.75, Math.min(1.35, captionScale));
  const fontSize = Math.round(
    baseSide * (isVertical ? 0.068 : 0.058) * clampedScale
  );

  const yRatio =
    captionPosition === 'upper'
      ? isVertical
        ? 0.24
        : 0.2
      : captionPosition === 'center'
        ? 0.52
        : isVertical
          ? 0.74
          : 0.84;

  const centerY = Math.round(canvasHeight * yRatio);
  const maxLineWidth = canvasWidth * 0.86;

  // Quick 80ms entrance pop for each new phrase
  const phraseAge = Math.max(0, outputTimeSec - phrase.outputStart);
  const entranceProgress = Math.min(1, phraseAge / 0.08);
  const entranceScale = 0.92 + 0.08 * entranceProgress;

  const isUppercase = style === 'bold-pop' || style === 'neon-glow';
  const fontWeight = style === 'clean-minimal' ? '600' : '900';

  ctx.save();
  ctx.translate(canvasWidth / 2, centerY);
  ctx.scale(entranceScale, entranceScale);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  // Fit font size if phrase is slightly wider than safe zone
  let activeFontSize = fontSize;
  const displayTexts = phrase.words.map((w) =>
    isUppercase ? w.text.toUpperCase() : w.text
  );

  const measureLine = (size: number) => {
    ctx.font = `${fontWeight} ${size}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    // Generous inter-word gap so thick strokes & active-word pop scale never collide
    const baseSpace = ctx.measureText(' ').width;
    const spaceW =
      style === 'bold-pop' || style === 'neon-glow'
        ? Math.max(baseSpace * 1.85, size * 0.38)
        : Math.max(baseSpace * 1.45, size * 0.3);
    const widths = displayTexts.map((t) => ctx.measureText(t).width);
    const totalW =
      widths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, widths.length - 1);
    return { widths, spaceW, totalW };
  };

  let layout = measureLine(activeFontSize);
  if (layout.totalW > maxLineWidth && layout.totalW > 0) {
    activeFontSize = Math.max(
      18,
      Math.floor(activeFontSize * (maxLineWidth / layout.totalW))
    );
    layout = measureLine(activeFontSize);
  }

  const startX = -layout.totalW / 2;

  // Optional subtle glass bar behind the whole phrase for clean-minimal & karaoke-pill
  if (style === 'clean-minimal' || style === 'karaoke-pill') {
    const padX = activeFontSize * 0.48;
    const padY = activeFontSize * 0.32;
    ctx.fillStyle =
      style === 'clean-minimal'
        ? 'rgba(9, 9, 11, 0.72)'
        : 'rgba(9, 9, 11, 0.52)';
    drawRoundedRect(
      ctx,
      startX - padX,
      -activeFontSize * 0.62 - padY * 0.4,
      layout.totalW + padX * 2,
      activeFontSize * 1.24 + padY * 0.8,
      activeFontSize * 0.35
    );
    ctx.fill();
  }

  let cursorX = startX;

  for (let i = 0; i < phrase.words.length; i++) {
    const word = phrase.words[i];
    const text = displayTexts[i];
    const wWidth = layout.widths[i];

    const isActive =
      outputTimeSec >= word.outputStart - 0.02 &&
      outputTimeSec <= word.outputEnd + 0.04;
    const isSpoken = outputTimeSec > word.outputEnd + 0.04;

    ctx.save();
    const wordCenterX = cursorX + wWidth / 2;

    if (style === 'bold-pop') {
      const popScale = isActive ? 1.06 : 1.0;
      ctx.translate(wordCenterX, 0);
      ctx.scale(popScale, popScale);
      ctx.translate(-wWidth / 2, 0);

      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(4, activeFontSize * 0.16);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = activeFontSize * 0.25;
      ctx.shadowOffsetY = activeFontSize * 0.08;
      ctx.strokeText(text, 0, 0);

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      if (isActive) {
        ctx.fillStyle = word.isEmphasis ? '#4ade80' : '#facc15';
      } else {
        ctx.fillStyle = '#ffffff';
      }
      ctx.fillText(text, 0, 0);
    } else if (style === 'karaoke-pill') {
      if (isActive) {
        const pillPadX = activeFontSize * 0.22;
        const pillPadY = activeFontSize * 0.22;
        ctx.fillStyle = word.isEmphasis ? '#db2777' : '#7c3aed';
        drawRoundedRect(
          ctx,
          cursorX - pillPadX,
          -activeFontSize * 0.56 - pillPadY * 0.35,
          wWidth + pillPadX * 2,
          activeFontSize * 1.12 + pillPadY * 0.7,
          activeFontSize * 0.28
        );
        ctx.fill();
      }

      ctx.fillStyle = isActive
        ? '#ffffff'
        : isSpoken
          ? 'rgba(255, 255, 255, 0.92)'
          : 'rgba(255, 255, 255, 0.65)';
      ctx.fillText(text, cursorX, 0);
    } else if (style === 'clean-minimal') {
      ctx.fillStyle = isActive
        ? word.isEmphasis
          ? '#c084fc'
          : '#ffffff'
        : isSpoken
          ? 'rgba(255, 255, 255, 0.85)'
          : 'rgba(255, 255, 255, 0.55)';
      ctx.fillText(text, cursorX, 0);
    } else if (style === 'neon-glow') {
      const popScale = isActive ? 1.05 : 1.0;
      ctx.translate(wordCenterX, 0);
      ctx.scale(popScale, popScale);
      ctx.translate(-wWidth / 2, 0);

      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, activeFontSize * 0.12);
      ctx.strokeStyle = 'rgba(9, 9, 11, 0.9)';
      ctx.strokeText(text, 0, 0);

      if (isActive) {
        const neonColor = word.isEmphasis ? '#f472b6' : '#38bdf8';
        ctx.shadowColor = neonColor;
        ctx.shadowBlur = activeFontSize * 0.45;
        ctx.fillStyle = neonColor;
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = activeFontSize * 0.15;
        ctx.fillStyle = '#f4f4f5';
      }
      ctx.fillText(text, 0, 0);
    }

    ctx.restore();
    cursorX += wWidth + layout.spaceW;
  }

  ctx.restore();
}
