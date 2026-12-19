import React from 'react';
import { Flame, Smartphone, Sparkles, ArrowLeft } from 'lucide-react';
import type { ViralShortCandidate } from '../types/edl';
import { formatTime } from '../engine/edlUtils';

interface ViralShortsPanelProps {
  candidates: ViralShortCandidate[];
  activeShortId: string | null;
  onSelectShort: (candidate: ViralShortCandidate) => void;
  onReturnToFullVideo: () => void;
}

export const ViralShortsPanel: React.FC<ViralShortsPanelProps> = ({
  candidates,
  activeShortId,
  onSelectShort,
  onReturnToFullVideo,
}) => {
  if (candidates.length === 0) return null;

  return (
    <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500 to-rose-600 flex items-center justify-center">
            <Flame className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              Viral Shorts Extractor (Top {candidates.length} Highlights)
            </h3>
            <p className="text-[11px] text-zinc-400">
              Auto-ranked 9:16 Reels/Shorts/TikTok clips with hooks, Bold Pop
              captions &amp; face-tracked framing
            </p>
          </div>
        </div>

        {activeShortId && (
          <button
            type="button"
            onClick={onReturnToFullVideo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Full Video
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {candidates.map((cand) => {
          const isActive = activeShortId === cand.id;
          return (
            <div
              key={cand.id}
              className={`p-4 rounded-xl border flex flex-col justify-between gap-3 transition-all ${
                isActive
                  ? 'bg-gradient-to-b from-violet-600/20 to-fuchsia-600/10 border-violet-500 shadow-lg shadow-violet-950/40'
                  : 'bg-zinc-950/75 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/40 text-[11px] font-bold text-amber-300">
                    <Sparkles className="w-3 h-3" />
                    #{cand.rank} • {cand.viralityScore}/100
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">
                    {formatTime(cand.durationSec)} ({formatTime(cand.startSec)}–
                    {formatTime(cand.endSec)})
                  </span>
                </div>

                <h4 className="text-sm font-semibold text-zinc-100 leading-snug line-clamp-2">
                  {cand.title}
                </h4>

                <p className="text-[11px] text-zinc-400 line-clamp-2">
                  &ldquo;{cand.previewSnippet}&rdquo;
                </p>

                <div className="flex flex-wrap gap-1">
                  {cand.reasons.map((reason) => (
                    <span
                      key={reason}
                      className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-300"
                    >
                      {reason}
                    </span>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectShort(cand)}
                className={`w-full py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all ${
                  isActive
                    ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-200'
                    : 'bg-zinc-900 hover:bg-violet-600 text-zinc-200 hover:text-white border border-zinc-800'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                {isActive
                  ? 'Loaded in Preview (Ready to Export)'
                  : 'Preview & Export 9:16 Short'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
