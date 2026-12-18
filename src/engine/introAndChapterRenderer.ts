import type { ChannelBranding, IntroAnimationStyle } from '../types/edl';
import { getBrandLogoImage } from './brandKitStore';

export const INTRO_ANIMATION_STYLES: Array<{
  id: IntroAnimationStyle;
  label: string;
  hint: string;
}> = [
  {
    id: 'mosh-prism',
    label: 'Prism Monogram',
    hint: 'Midnight studio + dual-tone prism badge & tracked tagline',
  },
  {
    id: 'minimal-bold',
    label: 'Minimal Bold',
    hint: 'Pure black + crisp bold centered typography',
  },
  {
    id: 'neon-pulse',
    label: 'Neon Pulse',
    hint: 'Dark studio + glowing cyan/magenta neon sweep',
  },
  {
    id: 'cinematic-reveal',
    label: 'Cinematic Reveal',
    hint: 'Expanding light-bar wipe with letter-spacing reveal',
  },
  {
    id: 'kinetic-slide',
    label: 'Kinetic Slide',
    hint: 'Vertical accent bar + split-mask slide-in',
  },
];

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function easeOutBack(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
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

function drawTrackedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  letterSpacing: number
): void {
  const chars = Array.from(text);
  if (chars.length === 0) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalW =
    widths.reduce((a, b) => a + b, 0) +
    letterSpacing * Math.max(0, chars.length - 1);
  let x = centerX - totalW / 2;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + letterSpacing;
  }
}

function wrapTitleLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines.slice(0, 3);
}

/**
 * Renders one of the 5 Studio Channel Intro animations (2.6s sequence before video starts).
 * `progress` runs from 0.0 -> 1.0 across the intro block.
 */
export function renderChannelIntroFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  branding: ChannelBranding,
  progress: number,
  width: number,
  height: number
): void {
  const name = (branding.channelName || 'YOUR CHANNEL').trim();
  const tagline = (branding.tagline || '').trim();
  const style = branding.introStyle;
  const primaryColor = branding.primaryColor || '#8b5cf6';
  const accentColor = branding.accentColor || '#f43f8e';
  const logoImg = getBrandLogoImage(branding.logoDataUrl);

  const baseSide = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;

  // Global fade-out in final 16% of intro
  const exitAlpha =
    progress > 0.84 ? Math.max(0, 1 - (progress - 0.84) / 0.16) : 1;

  ctx.save();

  if (style === 'mosh-prism') {
    // Deep midnight navy studio canvas (inspired by reference screenshot 1)
    ctx.fillStyle = '#090916';
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, baseSide * 0.65);
    glow.addColorStop(0, 'rgba(139, 92, 246, 0.16)');
    glow.addColorStop(0.55, 'rgba(244, 63, 142, 0.06)');
    glow.addColorStop(1, 'rgba(9, 9, 22, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.globalAlpha = exitAlpha;

    const badgeT = easeOutBack(Math.min(1, progress / 0.32));
    const textT = easeOutCubic(Math.max(0, (progress - 0.16) / 0.28));
    const subT = easeOutCubic(Math.max(0, (progress - 0.34) / 0.28));

    const titleSize = Math.round(baseSide * 0.105);
    const badgeSize = Math.round(titleSize * 1.15);
    const gap = Math.round(titleSize * 0.32);

    ctx.font = `900 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const upperName = name.toUpperCase();
    let activeTitleSize = titleSize;
    let nameW = ctx.measureText(upperName).width;
    const maxTotalW = width * 0.82;
    if (badgeSize + gap + nameW > maxTotalW && nameW > 0) {
      const ratio = (maxTotalW - badgeSize - gap) / nameW;
      activeTitleSize = Math.max(24, Math.floor(titleSize * ratio));
      ctx.font = `900 ${activeTitleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      nameW = ctx.measureText(upperName).width;
    }

    const totalRowW = badgeSize + gap + nameW;
    const rowStartX = cx - totalRowW / 2;
    const rowCenterY = tagline ? cy - activeTitleSize * 0.18 : cy;

    // Uploaded Brand Logo OR Dual-overlapping geometric prism badge
    ctx.save();
    ctx.translate(rowStartX + badgeSize / 2, rowCenterY);
    ctx.scale(badgeT, badgeT);

    if (logoImg) {
      const aspect = logoImg.naturalWidth / Math.max(1, logoImg.naturalHeight);
      const drawW = aspect >= 1 ? badgeSize : badgeSize * aspect;
      const drawH = aspect >= 1 ? badgeSize / aspect : badgeSize;
      ctx.shadowColor = primaryColor;
      ctx.shadowBlur = 22;
      ctx.drawImage(logoImg, -drawW / 2, -drawH / 2, drawW, drawH);
    } else {
      // Left accent wing
      ctx.save();
      ctx.rotate(-0.22);
      ctx.fillStyle = accentColor;
      drawRoundedRect(
        ctx,
        -badgeSize * 0.44,
        -badgeSize * 0.44,
        badgeSize * 0.56,
        badgeSize * 0.88,
        badgeSize * 0.18
      );
      ctx.fill();
      ctx.restore();

      // Right primary wing
      ctx.save();
      ctx.rotate(0.22);
      ctx.fillStyle = primaryColor;
      ctx.globalAlpha = exitAlpha * 0.88;
      drawRoundedRect(
        ctx,
        -badgeSize * 0.12,
        -badgeSize * 0.44,
        badgeSize * 0.56,
        badgeSize * 0.88,
        badgeSize * 0.18
      );
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.font = `900 ${Math.round(badgeSize * 0.44)}px "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(upperName.charAt(0) || 'A', 0, 2);
    }
    ctx.restore();

    // Bold uppercase Channel Name
    ctx.save();
    ctx.globalAlpha = exitAlpha * textT;
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${activeTitleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      upperName,
      rowStartX + badgeSize + gap + (1 - textT) * 32,
      rowCenterY
    );
    ctx.restore();

    // Wide-tracked Tagline below
    if (tagline) {
      const subSize = Math.max(12, Math.round(activeTitleSize * 0.24));
      ctx.save();
      ctx.globalAlpha = exitAlpha * subT * 0.85;
      ctx.fillStyle = '#d4d4d8';
      ctx.font = `500 ${subSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textBaseline = 'middle';
      drawTrackedText(
        ctx,
        tagline.toUpperCase(),
        cx,
        rowCenterY + activeTitleSize * 0.78 + (1 - subT) * 14,
        subSize * 0.42
      );
      ctx.restore();
    }
  } else if (style === 'minimal-bold') {
    // Pure jet-black canvas + bold centered white typography (inspired by reference screenshot 2)
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const enterT = easeOutCubic(Math.min(1, progress / 0.34));
    const scale = 0.92 + 0.08 * enterT;
    const titleSize = Math.round(baseSide * 0.095);

    ctx.save();
    ctx.globalAlpha = exitAlpha * enterT;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapTitleLines(ctx, name, width * 0.82);
    const lineH = titleSize * 1.24;
    const startY = -((lines.length - 1) * lineH) / 2 - (tagline ? titleSize * 0.25 : 0);

    lines.forEach((line, i) => {
      ctx.fillText(line, 0, startY + i * lineH);
    });

    if (tagline) {
      const subT = easeOutCubic(Math.max(0, (progress - 0.26) / 0.28));
      const subSize = Math.max(14, Math.round(titleSize * 0.3));
      ctx.globalAlpha = exitAlpha * subT * 0.72;
      ctx.fillStyle = '#a1a1aa';
      ctx.font = `500 ${subSize}px "Inter", sans-serif`;
      ctx.fillText(
        tagline,
        0,
        startY + lines.length * lineH + subSize * 0.45
      );
    }
    ctx.restore();
  } else if (style === 'neon-pulse') {
    ctx.fillStyle = '#070712';
    ctx.fillRect(0, 0, width, height);

    const enterT = easeOutCubic(Math.min(1, progress / 0.3));
    const sweepX = width * (progress * 1.4 - 0.2);

    // Animated diagonal neon sweep
    const beam = ctx.createLinearGradient(sweepX - 200, 0, sweepX + 200, height);
    beam.addColorStop(0, 'rgba(56, 189, 248, 0)');
    beam.addColorStop(0.5, 'rgba(217, 70, 239, 0.16)');
    beam.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, width, height);

    const titleSize = Math.round(baseSide * 0.1);
    ctx.save();
    ctx.globalAlpha = exitAlpha * enterT;
    ctx.font = `900 ${titleSize}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 32;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name.toUpperCase(), cx, cy - (tagline ? titleSize * 0.22 : 0));

    // Glowing gradient underline
    const lineW = Math.min(width * 0.55, ctx.measureText(name.toUpperCase()).width) * enterT;
    const lineGrad = ctx.createLinearGradient(cx - lineW / 2, 0, cx + lineW / 2, 0);
    lineGrad.addColorStop(0, '#38bdf8');
    lineGrad.addColorStop(1, '#e879f9');
    ctx.shadowColor = '#e879f9';
    ctx.shadowBlur = 18;
    ctx.fillStyle = lineGrad;
    drawRoundedRect(ctx, cx - lineW / 2, cy + titleSize * 0.36, lineW, 5, 3);
    ctx.fill();

    if (tagline) {
      const subSize = Math.max(13, Math.round(titleSize * 0.26));
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#bae6fd';
      ctx.font = `600 ${subSize}px "Inter", sans-serif`;
      drawTrackedText(ctx, tagline.toUpperCase(), cx, cy + titleSize * 0.8, subSize * 0.28);
    }
    ctx.restore();
  } else if (style === 'cinematic-reveal') {
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, width, height);

    const wipeT = easeOutCubic(Math.min(1, progress / 0.35));
    const textT = easeOutCubic(Math.max(0, (progress - 0.12) / 0.45));
    const titleSize = Math.round(baseSide * 0.088);

    ctx.save();
    ctx.globalAlpha = exitAlpha * textT;
    ctx.fillStyle = '#fafafa';
    ctx.font = `800 ${titleSize}px "Inter", sans-serif`;
    ctx.textBaseline = 'middle';
    // Cinematic expanding letter-spacing
    const spacing = titleSize * (0.04 + 0.16 * progress);
    drawTrackedText(
      ctx,
      name.toUpperCase(),
      cx,
      cy - (tagline ? titleSize * 0.25 : 0),
      spacing
    );

    // Thin gold/white cinematic hairline
    const barW = width * 0.42 * wipeT;
    ctx.fillStyle = 'rgba(250, 204, 21, 0.85)';
    ctx.fillRect(cx - barW / 2, cy + titleSize * 0.38, barW, 2);

    if (tagline) {
      const subSize = Math.max(12, Math.round(titleSize * 0.26));
      ctx.fillStyle = '#a1a1aa';
      ctx.font = `500 ${subSize}px "Inter", sans-serif`;
      drawTrackedText(ctx, tagline.toUpperCase(), cx, cy + titleSize * 0.78, subSize * 0.32);
    }
    ctx.restore();
  } else {
    // 'kinetic-slide'
    ctx.fillStyle = '#0b0b12';
    ctx.fillRect(0, 0, width, height);

    const barT = easeOutCubic(Math.min(1, progress / 0.25));
    const slideT = easeOutCubic(Math.max(0, (progress - 0.15) / 0.3));
    const titleSize = Math.round(baseSide * 0.095);
    const barH = titleSize * (tagline ? 1.75 : 1.15) * barT;

    ctx.save();
    ctx.globalAlpha = exitAlpha;
    ctx.font = `900 ${titleSize}px "Inter", sans-serif`;
    const upperName = name.toUpperCase();
    const nameW = Math.min(width * 0.7, ctx.measureText(upperName).width);
    const barX = cx - nameW / 2 - titleSize * 0.32;

    // Vertical glowing accent bar
    const grad = ctx.createLinearGradient(0, cy - barH / 2, 0, cy + barH / 2);
    grad.addColorStop(0, '#a855f7');
    grad.addColorStop(1, '#38bdf8');
    ctx.fillStyle = grad;
    drawRoundedRect(ctx, barX, cy - barH / 2, Math.max(6, titleSize * 0.12), barH, 4);
    ctx.fill();

    // Masked slide-in text
    ctx.beginPath();
    ctx.rect(barX + titleSize * 0.16, 0, width, height);
    ctx.clip();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const textX = barX + titleSize * 0.32 - (1 - slideT) * 120;
    ctx.fillText(upperName, textX, cy - (tagline ? titleSize * 0.24 : 0));

    if (tagline) {
      const subSize = Math.max(13, Math.round(titleSize * 0.28));
      ctx.fillStyle = '#c4b5fd';
      ctx.font = `600 ${subSize}px "Inter", sans-serif`;
      ctx.fillText(tagline, textX, cy + titleSize * 0.45);
    }
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Renders a sleek full-screen Chapter / Part Divider Card (inspired by Screenshot 2:
 * crisp pure black background, subtle PART pill badge, bold centered white title).
 */
export function renderChapterCardFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  partLabel: string,
  title: string,
  progress: number,
  width: number,
  height: number
): void {
  const baseSide = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;

  const enterT = easeOutCubic(Math.min(1, progress / 0.28));
  const exitAlpha =
    progress > 0.8 ? Math.max(0, 1 - (progress - 0.8) / 0.2) : 1;

  ctx.save();
  // Pure clean studio black (matches reference screenshot 2)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  ctx.globalAlpha = exitAlpha * enterT;
  const scale = 0.94 + 0.06 * enterT;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const titleSize = Math.round(baseSide * 0.082);
  ctx.font = `800 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const lines = wrapTitleLines(ctx, title, width * 0.78);
  const lineH = titleSize * 1.28;
  const blockH = lines.length * lineH;

  // Subtle PART 01 / PART 02 pill above the bold title
  if (partLabel) {
    const pillFontSize = Math.max(13, Math.round(titleSize * 0.28));
    ctx.font = `700 ${pillFontSize}px "Inter", sans-serif`;
    const pillText = partLabel.toUpperCase();
    const pillW = ctx.measureText(pillText).width + pillFontSize * 2.2;
    const pillH = pillFontSize * 2.1;
    const pillY = -blockH / 2 - pillH - titleSize * 0.38;

    ctx.fillStyle = 'rgba(139, 92, 246, 0.2)';
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.65)';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, -pillW / 2, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ddd6fe';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, 0, pillY + pillH / 2);
  }

  // Bold centered white title lines
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const startY = -((lines.length - 1) * lineH) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, 0, startY + idx * lineH);
  });

  // Clean expanding gradient accent rule below
  const accentW = Math.min(width * 0.24, 180) * enterT;
  const grad = ctx.createLinearGradient(-accentW / 2, 0, accentW / 2, 0);
  grad.addColorStop(0, '#8b5cf6');
  grad.addColorStop(1, '#f43f8e');
  ctx.fillStyle = grad;
  drawRoundedRect(
    ctx,
    -accentW / 2,
    blockH / 2 + titleSize * 0.25,
    accentW,
    4,
    2
  );
  ctx.fill();

  ctx.restore();
}

/**
 * Renders a sleek 3.0s Animated Brand Outro Card ("Like, Share & Subscribe" + Logo + Handle).
 */
export function renderChannelOutroFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  branding: ChannelBranding,
  progress: number,
  width: number,
  height: number
): void {
  const name = (branding.channelName || 'THANKS FOR WATCHING').trim();
  const cta = (branding.outroCta || 'LIKE, SHARE & SUBSCRIBE').trim();
  const handle = (branding.outroHandle || branding.tagline || '').trim();
  const primaryColor = branding.primaryColor || '#8b5cf6';
  const accentColor = branding.accentColor || '#f43f8e';
  const logoImg = getBrandLogoImage(branding.logoDataUrl);

  const baseSide = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;

  const enterT = easeOutCubic(Math.min(1, progress / 0.25));
  const exitAlpha =
    progress > 0.86 ? Math.max(0, 1 - (progress - 0.86) / 0.14) : 1;

  ctx.save();
  ctx.fillStyle = '#070712';
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient brand glow
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, baseSide * 0.65);
  glow.addColorStop(0, `${primaryColor}33`);
  glow.addColorStop(0.55, `${accentColor}14`);
  glow.addColorStop(1, 'rgba(7, 7, 18, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  ctx.globalAlpha = exitAlpha * enterT;

  const titleSize = Math.round(baseSide * 0.082);
  const logoSize = Math.round(baseSide * 0.14);

  // 1. Brand Logo or glowing monogram above title
  const logoY = cy - titleSize * 1.45;
  ctx.save();
  ctx.translate(cx, logoY);
  const logoScale = easeOutBack(Math.min(1, progress / 0.3));
  ctx.scale(logoScale, logoScale);
  if (logoImg) {
    const aspect = logoImg.naturalWidth / Math.max(1, logoImg.naturalHeight);
    const dw = aspect >= 1 ? logoSize : logoSize * aspect;
    const dh = aspect >= 1 ? logoSize / aspect : logoSize;
    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 24;
    ctx.drawImage(logoImg, -dw / 2, -dh / 2, dw, dh);
  } else {
    const badgeGrad = ctx.createLinearGradient(-logoSize / 2, -logoSize / 2, logoSize / 2, logoSize / 2);
    badgeGrad.addColorStop(0, primaryColor);
    badgeGrad.addColorStop(1, accentColor);
    ctx.fillStyle = badgeGrad;
    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 24;
    drawRoundedRect(ctx, -logoSize * 0.42, -logoSize * 0.42, logoSize * 0.84, logoSize * 0.84, logoSize * 0.24);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(logoSize * 0.42)}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.charAt(0).toUpperCase() || 'A', 0, 2);
  }
  ctx.restore();

  // 2. Channel Name / Thanks Heading
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${titleSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.toUpperCase(), cx, cy - titleSize * 0.15);

  // 3. Pulsing CTA Subscribe Pill Button
  const pillT = easeOutBack(Math.max(0, (progress - 0.18) / 0.28));
  const pulse = 1 + Math.sin(progress * Math.PI * 5) * 0.025;
  const ctaFontSize = Math.max(15, Math.round(titleSize * 0.34));
  ctx.font = `800 ${ctaFontSize}px "Inter", sans-serif`;
  const ctaText = cta.toUpperCase();
  const pillW = Math.min(width * 0.82, ctx.measureText(ctaText).width + ctaFontSize * 2.6);
  const pillH = ctaFontSize * 2.25;
  const pillY = cy + titleSize * 0.88;

  ctx.save();
  ctx.translate(cx, pillY);
  ctx.scale(pillT * pulse, pillT * pulse);
  const pillGrad = ctx.createLinearGradient(-pillW / 2, 0, pillW / 2, 0);
  pillGrad.addColorStop(0, primaryColor);
  pillGrad.addColorStop(1, accentColor);
  ctx.fillStyle = pillGrad;
  ctx.shadowColor = accentColor;
  ctx.shadowBlur = 24;
  drawRoundedRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, pillH / 2);
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ctaText, 0, 1);
  ctx.restore();

  // 4. Optional Handle / Tagline below
  if (handle) {
    const hSize = Math.max(13, Math.round(titleSize * 0.26));
    ctx.fillStyle = '#a1a1aa';
    ctx.font = `600 ${hSize}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawTrackedText(ctx, handle.toUpperCase(), cx, pillY + pillH * 0.95, hSize * 0.22);
  }

  ctx.restore();
}

/**
 * Renders a subtle Brand Kit corner watermark on video frames when enabled.
 */
export function renderBrandWatermark(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  branding: ChannelBranding,
  width: number,
  height: number
): void {
  if (!branding?.showWatermark) return;
  const logoImg = getBrandLogoImage(branding.logoDataUrl);
  const name = branding.channelName.trim();
  if (!logoImg && !name) return;

  const baseSide = Math.min(width, height);
  const pad = Math.round(baseSide * 0.032);
  const logoSize = Math.round(baseSide * 0.044);
  const fontSize = Math.max(12, Math.round(baseSide * 0.024));

  ctx.save();
  ctx.globalAlpha = 0.68;

  ctx.font = `700 ${fontSize}px "Inter", sans-serif`;
  const textW = name ? ctx.measureText(name).width : 0;
  const badgeW =
    (logoImg ? logoSize + (name ? 8 : 0) : 0) + textW + pad * 0.9;
  const badgeH = Math.max(logoSize, fontSize) + pad * 0.55;

  const x = width - badgeW - pad;
  const y = pad + 8;

  ctx.fillStyle = 'rgba(9, 9, 11, 0.55)';
  drawRoundedRect(ctx, x, y, badgeW, badgeH, badgeH / 2);
  ctx.fill();

  let cursorX = x + pad * 0.45;
  if (logoImg) {
    ctx.drawImage(logoImg, cursorX, y + (badgeH - logoSize) / 2, logoSize, logoSize);
    cursorX += logoSize + 8;
  }

  if (name) {
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, cursorX, y + badgeH / 2);
  }

  ctx.restore();
}
