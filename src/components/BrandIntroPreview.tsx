import React, { useEffect, useRef, useState } from 'react';
import type { ChannelBranding } from '../types/edl';
import {
  renderChannelIntroFrame,
  renderChannelOutroFrame,
} from '../engine/introAndChapterRenderer';
import { preloadBrandLogoImage } from '../engine/brandKitStore';

interface BrandIntroPreviewProps {
  branding: ChannelBranding;
}

export const BrandIntroPreview: React.FC<BrandIntroPreviewProps> = ({
  branding,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<'intro' | 'outro'>('intro');
  const [replayNonce, setReplayNonce] = useState<number>(0);

  useEffect(() => {
    let rafId = 0;
    let cancelled = false;
    const durationMs = mode === 'intro' ? 2600 : 3000;
    const pauseMs = 600;
    const cycleMs = durationMs + pauseMs;
    const startWall = performance.now();

    void preloadBrandLogoImage(branding.logoDataUrl);

    const drawLoop = (now: number) => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const elapsed = (now - startWall) % cycleMs;
        const progress = Math.min(1, elapsed / durationMs);

        if (mode === 'intro') {
          renderChannelIntroFrame(
            ctx,
            branding,
            progress,
            canvas.width,
            canvas.height
          );
        } else {
          renderChannelOutroFrame(
            ctx,
            branding,
            progress,
            canvas.width,
            canvas.height
          );
        }
      }
      rafId = requestAnimationFrame(drawLoop);
    };

    rafId = requestAnimationFrame(drawLoop);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [branding, mode, replayNonce]);

  return (
    <div className="p-4 rounded-sm bg-surface-container-lowest border border-outline-variant flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-sm bg-surface-container border border-outline-variant gap-1">
          <button
            type="button"
            onClick={() => setMode('intro')}
            className={`px-2 py-1 rounded-sm font-label text-label-md transition-colors duration-state-change ${
              mode === 'intro'
                ? 'bg-primary-container text-on-primary-container font-semibold'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Intro Preview
          </button>
          <button
            type="button"
            onClick={() => setMode('outro')}
            className={`px-2 py-1 rounded-sm font-label text-label-md transition-colors duration-state-change ${
              mode === 'outro'
                ? 'bg-primary-container text-on-primary-container font-semibold'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Outro Preview
          </button>
        </div>

        <button
          type="button"
          onClick={() => setReplayNonce((n) => n + 1)}
          aria-label="Replay intro preview"
          className="p-1 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors duration-state-change"
          title="Replay animation"
        >
          <span
            className="material-symbols-outlined text-[16px]"
            aria-hidden="true"
          >
            refresh
          </span>
        </button>
      </div>

      <div className="aspect-video w-full rounded-sm bg-surface-dim border border-outline-variant overflow-hidden flex items-center justify-center">
        <canvas
          ref={canvasRef}
          width={640}
          height={360}
          className="w-full h-full object-contain"
        />
      </div>
    </div>
  );
};
