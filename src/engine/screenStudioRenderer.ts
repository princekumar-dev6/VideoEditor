import type {
  ScreenStudioSettings,
  WallpaperStyle,
  ZoomCue,
  ZoomTargetCue,
} from '../types/edl';
import { computeFocusCropRect } from './edlUtils';
import { evaluateZoomAtTime } from './aiDirector';

export const DEFAULT_SCREEN_STUDIO: ScreenStudioSettings = {
  enabled: false,
  wallpaper: 'aurora-violet',
  paddingRatio: 0.075,
  cornerRadius: 22,
  windowChrome: true,
};

export const WALLPAPER_PRESETS: Array<{
  id: WallpaperStyle;
  label: string;
  previewCss: string;
}> = [
  {
    id: 'aurora-violet',
    label: 'Aurora Violet',
    previewCss: 'linear-gradient(135deg, #312e81 0%, #7c3aed 50%, #db2777 100%)',
  },
  {
    id: 'sunset-mesh',
    label: 'Sunset Mesh',
    previewCss: 'linear-gradient(135deg, #fb7185 0%, #f97316 55%, #facc15 100%)',
  },
  {
    id: 'ocean-glass',
    label: 'Ocean Glass',
    previewCss: 'linear-gradient(135deg, #0f172a 0%, #0284c7 55%, #2dd4bf 100%)',
  },
  {
    id: 'emerald-glow',
    label: 'Emerald Dev',
    previewCss: 'linear-gradient(135deg, #064e3b 0%, #10b981 55%, #38bdf8 100%)',
  },
  {
    id: 'midnight-slate',
    label: 'Midnight Dark',
    previewCss: 'linear-gradient(135deg, #09090b 0%, #1e1b4b 55%, #27272a 100%)',
  },
  {
    id: 'blurred-video',
    label: 'Blurred Video',
    previewCss: 'radial-gradient(circle, #52525b 0%, #18181b 100%)',
  },
];

function drawRoundedRectPath(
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

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export interface EvaluatedCamera {
  zoom: number;
  focusX: number;
  focusY: number;
  activeTargetId: string | null;
}

/**
 * Evaluates smooth camera zoom + focal target (focusX, focusY) at outputTimeSec.
 * User clickable ZoomTargetCues (1.5x–2.0x) take priority over ambient AI Director zooms.
 */
export function evaluateFocalZoomAtTime(
  zoomTargets: ZoomTargetCue[] | undefined,
  fallbackZoomCues: ZoomCue[],
  outputTimeSec: number,
  defaultFocus = { focusX: 0.5, focusY: 0.5 }
): EvaluatedCamera {
  if (zoomTargets && zoomTargets.length > 0) {
    for (const target of zoomTargets) {
      if (
        outputTimeSec >= target.outputStart &&
        outputTimeSec <= target.outputEnd
      ) {
        const dur = Math.max(0.4, target.outputEnd - target.outputStart);
        const t = (outputTimeSec - target.outputStart) / dur;
        let env = 1;
        if (t < 0.22) {
          env = smoothstep(t / 0.22);
        } else if (t > 0.78) {
          env = smoothstep((1 - t) / 0.22);
        }

        return {
          zoom: 1.0 + (target.zoom - 1.0) * env,
          focusX: defaultFocus.focusX + (target.focusX - defaultFocus.focusX) * env,
          focusY: defaultFocus.focusY + (target.focusY - defaultFocus.focusY) * env,
          activeTargetId: target.id,
        };
      }
    }
  }

  const aiZoom =
    fallbackZoomCues.length > 0
      ? evaluateZoomAtTime(fallbackZoomCues, outputTimeSec)
      : 1.0;

  return {
    zoom: aiZoom,
    focusX: defaultFocus.focusX,
    focusY: defaultFocus.focusY,
    activeTargetId: null,
  };
}

/**
 * Computes the inset Screen Studio window frame geometry inside the output canvas.
 */
export function computeScreenStudioWindowRect(
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  paddingRatio: number,
  chromeHeight: number
): { x: number; y: number; w: number; h: number; videoY: number; videoH: number } {
  const padX = canvasWidth * paddingRatio;
  const padY = canvasHeight * paddingRatio;
  const availW = Math.max(64, canvasWidth - padX * 2);
  const availH = Math.max(64, canvasHeight - padY * 2 - chromeHeight);

  const srcAspect = sourceWidth / Math.max(1, sourceHeight);
  const availAspect = availW / availH;

  let videoW: number;
  let videoH: number;

  if (srcAspect > availAspect) {
    videoW = availW;
    videoH = videoW / srcAspect;
  } else {
    videoH = availH;
    videoW = videoH * srcAspect;
  }

  const totalH = videoH + chromeHeight;
  const x = Math.round((canvasWidth - videoW) / 2);
  const y = Math.round((canvasHeight - totalH) / 2);

  return {
    x,
    y,
    w: Math.round(videoW),
    h: Math.round(totalH),
    videoY: Math.round(y + chromeHeight),
    videoH: Math.round(videoH),
  };
}

// Cache static gradient wallpapers onto offscreen canvases (eliminates 3x full-screen gradient fills per frame)
const wallpaperCanvasCache = new Map<string, HTMLCanvasElement>();

function getOrBuildGradientWallpaper(
  style: Exclude<WallpaperStyle, 'blurred-video'>,
  width: number,
  height: number
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${style}:${width}x${height}`;
  const cached = wallpaperCanvasCache.get(key);
  if (cached) return cached;

  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const octx = off.getContext('2d', { alpha: false });
  if (!octx) return null;

  const baseGrad = octx.createLinearGradient(0, 0, width, height);
  let orb1Color = 'rgba(192, 132, 252, 0.45)';
  let orb2Color = 'rgba(244, 114, 182, 0.4)';

  switch (style) {
    case 'sunset-mesh':
      baseGrad.addColorStop(0, '#4c0519');
      baseGrad.addColorStop(0.5, '#c2410c');
      baseGrad.addColorStop(1, '#d97706');
      orb1Color = 'rgba(251, 113, 133, 0.55)';
      orb2Color = 'rgba(253, 224, 71, 0.35)';
      break;
    case 'ocean-glass':
      baseGrad.addColorStop(0, '#082f49');
      baseGrad.addColorStop(0.5, '#0369a1');
      baseGrad.addColorStop(1, '#0d9488');
      orb1Color = 'rgba(56, 189, 248, 0.45)';
      orb2Color = 'rgba(45, 212, 191, 0.42)';
      break;
    case 'emerald-glow':
      baseGrad.addColorStop(0, '#022c22');
      baseGrad.addColorStop(0.5, '#047857');
      baseGrad.addColorStop(1, '#0284c7');
      orb1Color = 'rgba(52, 211, 153, 0.45)';
      orb2Color = 'rgba(56, 189, 248, 0.38)';
      break;
    case 'midnight-slate':
      baseGrad.addColorStop(0, '#09090b');
      baseGrad.addColorStop(0.5, '#18181b');
      baseGrad.addColorStop(1, '#1e1b4b');
      orb1Color = 'rgba(99, 102, 241, 0.28)';
      orb2Color = 'rgba(168, 85, 247, 0.22)';
      break;
    case 'aurora-violet':
    default:
      baseGrad.addColorStop(0, '#1e1b4b');
      baseGrad.addColorStop(0.5, '#5b21b6');
      baseGrad.addColorStop(1, '#9d174d');
      orb1Color = 'rgba(167, 139, 250, 0.48)';
      orb2Color = 'rgba(244, 114, 182, 0.42)';
      break;
  }

  octx.fillStyle = baseGrad;
  octx.fillRect(0, 0, width, height);

  const orb1 = octx.createRadialGradient(
    width * 0.2,
    height * 0.22,
    10,
    width * 0.2,
    height * 0.22,
    Math.max(width, height) * 0.55
  );
  orb1.addColorStop(0, orb1Color);
  orb1.addColorStop(1, 'rgba(0,0,0,0)');
  octx.fillStyle = orb1;
  octx.fillRect(0, 0, width, height);

  const orb2 = octx.createRadialGradient(
    width * 0.82,
    height * 0.78,
    10,
    width * 0.82,
    height * 0.78,
    Math.max(width, height) * 0.55
  );
  orb2.addColorStop(0, orb2Color);
  orb2.addColorStop(1, 'rgba(0,0,0,0)');
  octx.fillStyle = orb2;
  octx.fillRect(0, 0, width, height);

  if (wallpaperCanvasCache.size >= 4) {
    const oldest = wallpaperCanvasCache.keys().next().value;
    if (oldest) wallpaperCanvasCache.delete(oldest);
  }
  wallpaperCanvasCache.set(key, off);
  return off;
}

function drawWallpaperBackground(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  style: WallpaperStyle,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number
): void {
  if (style === 'blurred-video') {
    ctx.save();
    ctx.filter = 'blur(36px) brightness(0.62) saturate(1.25)';
    const cover = computeFocusCropRect(sourceWidth, sourceHeight, width, height, 1.15);
    ctx.drawImage(source, cover.dx, cover.dy, cover.drawW, cover.drawH);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(9, 9, 15, 0.28)';
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }

  const cached = getOrBuildGradientWallpaper(style, width, height);
  if (cached) {
    ctx.drawImage(cached, 0, 0);
    return;
  }

  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, width, height);
}

/**
 * Renders the video wrapped in a Screen Studio presentation frame:
 * Gradient/Blurred Wallpaper + Elevation Shadow + Rounded Window + Optional macOS Bar + Focal Zoom.
 */
export function drawScreenStudioFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  studio: ScreenStudioSettings,
  zoom: number,
  focusX: number,
  focusY: number,
  colorFilter: string
): void {
  const scaleFactor = Math.min(canvasWidth, canvasHeight) / 1080;
  const chromeHeight = studio.windowChrome
    ? Math.max(22, Math.round(32 * scaleFactor))
    : 0;
  const cornerRadius = Math.max(8, Math.round(studio.cornerRadius * scaleFactor));

  // 1. Wallpaper background
  drawWallpaperBackground(
    ctx,
    studio.wallpaper,
    source,
    sourceWidth,
    sourceHeight,
    canvasWidth,
    canvasHeight
  );

  // 2. Inset rounded window rect
  const rect = computeScreenStudioWindowRect(
    sourceWidth,
    sourceHeight,
    canvasWidth,
    canvasHeight,
    studio.paddingRatio,
    chromeHeight
  );

  // 3. Soft multi-layered drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
  ctx.shadowBlur = Math.round(54 * scaleFactor);
  ctx.shadowOffsetY = Math.round(20 * scaleFactor);
  ctx.fillStyle = '#09090b';
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, cornerRadius);
  ctx.fill();
  ctx.restore();

  // 4. Clipped window interior
  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, cornerRadius);
  ctx.clip();

  // Optional macOS window chrome bar
  if (studio.windowChrome && chromeHeight > 0) {
    ctx.fillStyle = 'rgba(24, 24, 27, 0.96)';
    ctx.fillRect(rect.x, rect.y, rect.w, chromeHeight);

    const dotR = Math.max(3.5, 5.2 * scaleFactor);
    const dotY = rect.y + chromeHeight / 2;
    const dotStartX = rect.x + Math.round(16 * scaleFactor);
    const dotGap = Math.round(18 * scaleFactor);
    const dotColors = ['#ff5f57', '#febc2e', '#28c840'];

    dotColors.forEach((col, i) => {
      ctx.beginPath();
      ctx.arc(dotStartX + i * dotGap, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    });

    // Subtle hairline divider below chrome bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(rect.x, rect.videoY - 1, rect.w, 1);
  }

  // Clipped video viewport with smooth 1.5x-2.0x focal zoom
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.videoY, rect.w, rect.videoH);
  ctx.clip();

  const crop = computeFocusCropRect(
    sourceWidth,
    sourceHeight,
    rect.w,
    rect.videoH,
    zoom,
    focusX,
    focusY
  );

  if (colorFilter !== 'none') ctx.filter = colorFilter;
  ctx.drawImage(
    source,
    rect.x + crop.dx,
    rect.videoY + crop.dy,
    crop.drawW,
    crop.drawH
  );
  if (colorFilter !== 'none') ctx.filter = 'none';
  ctx.restore();
  ctx.restore();

  // 5. Crisp glass rim stroke around outer frame
  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, cornerRadius);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = Math.max(1.2, 1.8 * scaleFactor);
  ctx.stroke();
  ctx.restore();
}
