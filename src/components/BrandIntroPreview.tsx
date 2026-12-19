import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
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
    <div className="rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800 flex flex-col">
      <div className="relative w-full aspect-video bg-black flex items-center justify-center">
        <canvas
          ref={canvasRef}
          width={640}
          height={360}
          className="w-full h-full object-contain"
        />

        {/* Intro / Outro Live Switcher */}
        <div className="absolute top-2 left-2 flex items-center gap-1 p-0.5 rounded-lg bg-zinc-950/85 backdrop-blur-md border border-zinc-800">
          <button
            type="button"
            onClick={() => setMode('intro')}
            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors ${
              mode === 'intro'
                ? 'bg-violet-600 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Intro Preview
          </button>
          <button
            type="button"
            onClick={() => setMode('outro')}
            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors ${
              mode === 'outro'
                ? 'bg-fuchsia-600 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Outro Preview
          </button>
        </div>

        <button
          type="button"
          onClick={() => setReplayNonce((n) => n + 1)}
          className="absolute top-2 right-2 p-1.5 rounded-lg bg-zinc-950/80 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition-colors"
          title="Replay animation"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
