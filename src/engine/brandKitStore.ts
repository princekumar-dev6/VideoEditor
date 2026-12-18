import type { ChannelBranding } from '../types/edl';

const BRAND_KIT_STORAGE_KEY = 'autocut-brand-kit-v1';

export const BRAND_COLOR_PALETTES: Array<{
  id: string;
  label: string;
  primary: string;
  accent: string;
}> = [
  { id: 'prism', label: 'Prism Violet', primary: '#8b5cf6', accent: '#f43f8e' },
  { id: 'cyber', label: 'Cyber Cyan', primary: '#0ea5e9', accent: '#d946ef' },
  { id: 'emerald', label: 'Studio Mint', primary: '#10b981', accent: '#38bdf8' },
  { id: 'sunset', label: 'Creator Gold', primary: '#f59e0b', accent: '#f43f5e' },
  { id: 'crimson', label: 'YouTube Red', primary: '#ef4444', accent: '#fb923c' },
];

export const DEFAULT_BRAND_KIT: ChannelBranding = {
  channelName: '',
  tagline: '',
  introStyle: 'mosh-prism',
  primaryColor: '#8b5cf6',
  accentColor: '#f43f8e',
  logoDataUrl: '',
  showWatermark: false,
  outroEnabled: true,
  outroCta: 'LIKE, SHARE & SUBSCRIBE',
  outroHandle: '',
};

export function loadSavedBrandKit(): ChannelBranding {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_BRAND_KIT };
    }
    const raw = window.localStorage.getItem(BRAND_KIT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BRAND_KIT };
    const parsed = JSON.parse(raw) as Partial<ChannelBranding>;
    return {
      ...DEFAULT_BRAND_KIT,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_BRAND_KIT };
  }
}

export function saveBrandKit(branding: ChannelBranding): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(BRAND_KIT_STORAGE_KEY, JSON.stringify(branding));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function clearSavedBrandKit(): ChannelBranding {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(BRAND_KIT_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_BRAND_KIT };
}

/**
 * Resizes an uploaded logo image file to <= 256x256 PNG data URL
 * so it stores cleanly in localStorage and renders fast on Canvas.
 */
export function resizeLogoFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read logo image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid logo image format.'));
      img.onload = () => {
        const maxSide = 256;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable for logo resize.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// Fast in-memory HTMLImageElement cache for Canvas rendering
const logoImageCache = new Map<string, HTMLImageElement>();

export function getBrandLogoImage(
  logoDataUrl?: string
): HTMLImageElement | null {
  if (!logoDataUrl) return null;
  const cached = logoImageCache.get(logoDataUrl);
  if (cached) {
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }

  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.src = logoDataUrl;
  logoImageCache.set(logoDataUrl, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function preloadBrandLogoImage(
  logoDataUrl?: string
): Promise<HTMLImageElement | null> {
  if (!logoDataUrl || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const existing = logoImageCache.get(logoDataUrl);
  if (existing && existing.complete && existing.naturalWidth > 0) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      logoImageCache.set(logoDataUrl, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = logoDataUrl;
  });
}
