import type {
  BRollAsset,
  BRollCue,
  BRollPlacementStyle,
  CaptionPhrase,
} from '../types/edl';
import { computeFocusCropRect } from './edlUtils';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'have', 'from',
  'they', 'will', 'would', 'there', 'their', 'what', 'about', 'which', 'when',
  'make', 'like', 'just', 'into', 'than', 'then', 'them', 'some', 'could',
  'very', 'been', 'more', 'here', 'also', 'only', 'going', 'really', 'actually',
  'basically', 'literally', 'because', 'thing', 'things', 'want', 'need',
]);

export interface TopicKeywordHit {
  keyword: string;
  outputTime: number;
}

/**
 * Extracts high-signal visual topic keywords & timestamps from output captions.
 */
export function extractTopicKeywords(
  captions: CaptionPhrase[],
  maxKeywords = 6
): TopicKeywordHit[] {
  const seen = new Set<string>();
  const hits: TopicKeywordHit[] = [];

  for (const phrase of captions) {
    for (const w of phrase.words) {
      const clean = w.text.toLowerCase().replace(/[^a-z]/g, '');
      if (clean.length < 4 || STOP_WORDS.has(clean) || seen.has(clean)) continue;
      seen.add(clean);
      hits.push({ keyword: clean, outputTime: phrase.outputStart });
      if (hits.length >= maxKeywords) return hits;
    }
  }
  return hits;
}

/**
 * Matches uploaded local B-Roll assets (or fetched stock photos) to spoken moments
 * in the edited timeline with smooth 3.4s display windows and non-overlapping cooldowns.
 */
export function scheduleBRollCues(
  assets: BRollAsset[],
  captions: CaptionPhrase[],
  totalDurationSec: number,
  style: BRollPlacementStyle
): BRollCue[] {
  if (assets.length === 0 || totalDurationSec < 4) return [];

  const cues: BRollCue[] = [];
  const usedAssetIds = new Set<string>();
  const cueDur = 3.4;
  const minGap = 6.5;

  const isSlotFree = (tStart: number, tEnd: number) =>
    !cues.some((c) => tStart < c.outputEnd + minGap && tEnd > c.outputStart - minGap);

  // Pass 1: Direct keyword matching against transcript captions
  if (captions.length > 0) {
    for (const asset of assets) {
      const assetKeys = asset.keywords
        .map((k) => k.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((k) => k.length >= 3);
      if (assetKeys.length === 0) continue;

      for (const phrase of captions) {
        if (phrase.outputStart < 3.2 || phrase.outputStart + cueDur > totalDurationSec - 2) {
          continue;
        }
        const matchWord = phrase.words.find((w) => {
          const clean = w.text.toLowerCase().replace(/[^a-z0-9]/g, '');
          return assetKeys.some((k) => clean.includes(k) || k.includes(clean));
        });
        if (matchWord && isSlotFree(phrase.outputStart, phrase.outputStart + cueDur)) {
          cues.push({
            id: `broll-${cues.length}`,
            assetId: asset.id,
            assetUrl: asset.url,
            assetKind: asset.kind,
            label: asset.name,
            outputStart: Math.round(phrase.outputStart * 1000) / 1000,
            outputEnd: Math.round(
              Math.min(totalDurationSec - 1, phrase.outputStart + cueDur) * 1000
            ) / 1000,
            style,
            matchedKeyword: matchWord.text,
          });
          usedAssetIds.add(asset.id);
          break;
        }
      }
    }
  }

  // Pass 2: Evenly distribute any remaining B-roll clips across open visual beats
  const remaining = assets.filter((a) => !usedAssetIds.has(a.id));
  if (remaining.length > 0) {
    const usableStart = Math.min(4.0, totalDurationSec * 0.15);
    const usableEnd = Math.max(usableStart + cueDur, totalDurationSec - 3.5);
    const span = Math.max(1, usableEnd - usableStart);
    const step = span / (remaining.length + 1);

    for (let i = 0; i < remaining.length; i++) {
      const asset = remaining[i];
      const idealStart = usableStart + step * (i + 1) - cueDur / 2;
      let chosenStart: number | null = null;

      // Try ideal slot first, then scan outward in 1s steps to avoid colliding with keyword cues
      for (let delta = 0; delta <= span; delta += 1.0) {
        const candidates =
          delta === 0
            ? [idealStart]
            : [idealStart + delta, idealStart - delta];
        for (const cand of candidates) {
          const s = Math.max(usableStart, Math.min(usableEnd - cueDur, cand));
          const e = Math.min(totalDurationSec - 0.5, s + cueDur);
          if (e - s >= 1.5 && isSlotFree(s, e)) {
            chosenStart = s;
            break;
          }
        }
        if (chosenStart !== null) break;
      }

      if (chosenStart !== null) {
        const end = Math.min(totalDurationSec - 0.5, chosenStart + cueDur);
        cues.push({
          id: `broll-${cues.length}`,
          assetId: asset.id,
          assetUrl: asset.url,
          assetKind: asset.kind,
          label: asset.name,
          outputStart: Math.round(chosenStart * 1000) / 1000,
          outputEnd: Math.round(end * 1000) / 1000,
          style,
        });
      }
    }
  }

  return cues.sort((a, b) => a.outputStart - b.outputStart);
}

/**
 * Optional free Pexels Stock Photo fetcher (uses user's free Pexels API key).
 */
export async function fetchPexelsStockBRoll(
  apiKey: string,
  keywords: string[]
): Promise<BRollAsset[]> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey || keywords.length === 0) return [];

  const assets: BRollAsset[] = [];
  const queries = keywords.slice(0, 4);

  for (const query of queries) {
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`,
      {
        headers: { Authorization: trimmedKey },
      }
    );
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Invalid Pexels API key. Check your free key at pexels.com/api.');
      }
      continue;
    }
    const data = (await res.json()) as {
      photos?: Array<{
        id: number;
        alt?: string;
        src?: { large?: string; landscape?: string };
      }>;
    };
    const photo = data.photos?.[0];
    const photoUrl = photo?.src?.landscape ?? photo?.src?.large;
    if (photo && photoUrl) {
      // Fetch as local Blob URL so Canvas export never gets tainted by cross-origin headers
      try {
        const imgRes = await fetch(photoUrl);
        const blob = await imgRes.blob();
        const localUrl = URL.createObjectURL(blob);
        assets.push({
          id: `pexels-${photo.id}`,
          kind: 'image',
          name: photo.alt || query,
          url: localUrl,
          keywords: [query],
        });
      } catch {
        // Skip if CORS blocks blob fetch
      }
    }
  }

  return assets;
}

// Fast in-memory image cache for B-Roll image rendering
const brollImageCache = new Map<string, HTMLImageElement>();

export function getCachedBRollImage(url: string): HTMLImageElement | null {
  const existing = brollImageCache.get(url);
  if (existing) {
    return existing.complete && existing.naturalWidth > 0 ? existing : null;
  }
  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  brollImageCache.set(url, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function preloadBRollImages(cues: BRollCue[]): Promise<void> {
  if (typeof Image === 'undefined') return Promise.resolve();
  const imageCues = cues.filter((c) => c.assetKind === 'image');
  return Promise.all(
    imageCues.map(
      (c) =>
        new Promise<void>((resolve) => {
          const existing = brollImageCache.get(c.assetUrl);
          if (existing && existing.complete && existing.naturalWidth > 0) {
            resolve();
            return;
          }
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            brollImageCache.set(c.assetUrl, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = c.assetUrl;
        })
    )
  ).then(() => undefined);
}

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

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

/**
 * Renders an active B-Roll overlay (image or video element) smoothly with either
 * 'fullscreen-fade' (Ken Burns dissolve) or 'pip-card' (floating glass card).
 */
export function renderBRollOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cues: BRollCue[] | undefined,
  brollEnabled: boolean,
  outputTimeSec: number,
  width: number,
  height: number,
  videoSourceLookup?: (assetId: string, localSec: number) => HTMLVideoElement | null
): void {
  if (!brollEnabled || !cues || cues.length === 0) return;

  const activeCue = cues.find(
    (c) => outputTimeSec >= c.outputStart && outputTimeSec <= c.outputEnd
  );
  if (!activeCue) return;

  const dur = Math.max(0.4, activeCue.outputEnd - activeCue.outputStart);
  const elapsed = outputTimeSec - activeCue.outputStart;
  const remaining = activeCue.outputEnd - outputTimeSec;
  const progress = Math.max(0, Math.min(1, elapsed / dur));

  const enterT = easeOutCubic(Math.min(1, elapsed / 0.3));
  const exitT = easeOutCubic(Math.min(1, remaining / 0.3));
  const alpha = Math.min(enterT, exitT);

  let source: CanvasImageSource | null = null;
  let srcW = 1920;
  let srcH = 1080;

  if (activeCue.assetKind === 'image') {
    const img = getCachedBRollImage(activeCue.assetUrl);
    if (!img) return;
    source = img;
    srcW = img.naturalWidth;
    srcH = img.naturalHeight;
  } else if (videoSourceLookup) {
    const vid = videoSourceLookup(activeCue.assetId, elapsed);
    if (!vid || vid.readyState < 2) return;
    source = vid;
    srcW = vid.videoWidth || 1280;
    srcH = vid.videoHeight || 720;
  }

  if (!source) return;

  const kenBurnsZoom = 1.0 + progress * 0.08;

  ctx.save();
  ctx.globalAlpha = alpha;

  if (activeCue.style === 'fullscreen-fade') {
    const crop = computeFocusCropRect(srcW, srcH, width, height, kenBurnsZoom);
    ctx.drawImage(source, crop.dx, crop.dy, crop.drawW, crop.drawH);
  } else {
    // Sleek floating Picture-in-Picture B-Roll card
    const isVertical = height > width;
    const cardW = Math.round(width * (isVertical ? 0.78 : 0.38));
    const cardH = Math.round(cardW * (9 / 16));
    const cardX = isVertical
      ? Math.round((width - cardW) / 2)
      : Math.round(width - cardW - width * 0.045);
    const targetY = Math.round(height * (isVertical ? 0.12 : 0.08));
    const slideY = (1 - enterT) * -24;
    const cardY = targetY + slideY;
    const radius = Math.max(12, Math.round(Math.min(width, height) * 0.02));

    // Soft drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = '#09090b';
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
    ctx.fill();
    ctx.restore();

    // Clipped B-Roll inside card
    ctx.save();
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
    ctx.clip();
    const crop = computeFocusCropRect(srcW, srcH, cardW, cardH, kenBurnsZoom);
    ctx.drawImage(source, cardX + crop.dx, cardY + crop.dy, crop.drawW, crop.drawH);
    ctx.restore();

    // Glass rim
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}
