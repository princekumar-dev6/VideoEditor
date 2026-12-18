import React from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import type { PipelineProgress, PipelineStage } from '../types/edl';

interface ProcessingViewProps {
  fileName: string;
  progress: PipelineProgress;
}

const STAGES: Array<{ id: PipelineStage; label: string; minPercent: number }> = [
  { id: 'validating', label: 'Inspecting video locally (0s upload)', minPercent: 6 },
  {
    id: 'cleaning_audio',
    label: 'Noise cancellation, -14 LUFS voice polish & silence cuts',
    minPercent: 25,
  },
  {
    id: 'transcribing',
    label: 'Transcribing word-level captions locally (Whisper AI)',
    minPercent: 55,
  },
  {
    id: 'directing',
    label: 'AI Director placing animated captions & emphasis zooms',
    minPercent: 90,
  },
];

export const ProcessingView: React.FC<ProcessingViewProps> = ({
  fileName,
  progress,
}) => {
  return (
    <div className="w-full max-w-lg mx-auto p-8 rounded-2xl bg-zinc-900/70 border border-zinc-800 shadow-2xl">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center">
          <Loader2 className="w-5 h-5 text-violet-400 animate-spin" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white truncate">
            Editing {fileName}
          </h2>
          <p className="text-xs text-zinc-400">{progress.message}</p>
        </div>
      </div>

      {/* Smooth Progress Bar */}
      <div className="w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden mb-6">
        <div
          className="h-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-violet-400 transition-all duration-300"
          style={{ width: `${Math.max(6, progress.percent)}%` }}
        />
      </div>

      {/* Stage Checklist */}
      <div className="space-y-3">
        {STAGES.map((st) => {
          const done = progress.percent > st.minPercent + 15;
          const active = !done && progress.percent >= st.minPercent;
          return (
            <div
              key={st.id}
              className={`flex items-center gap-2.5 text-sm ${
                done
                  ? 'text-emerald-300'
                  : active
                    ? 'text-zinc-100 font-medium'
                    : 'text-zinc-500'
              }`}
            >
              {done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : active ? (
                <Loader2 className="w-4 h-4 text-violet-400 animate-spin shrink-0" />
              ) : (
                <div className="w-4 h-4 rounded-full border border-zinc-700 shrink-0" />
              )}
              <span>{st.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
