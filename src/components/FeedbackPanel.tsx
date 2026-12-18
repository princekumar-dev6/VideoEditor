import React, { useState } from 'react';
import {
  RefreshCw,
  Wand2,
  MessageSquareText,
  History,
  Sparkles,
} from 'lucide-react';
import type { ProcessedProject } from '../engine/pipelineRunner';
import { QUICK_FEEDBACK_CHIPS } from '../engine/feedbackEngine';

interface FeedbackPanelProps {
  versions: ProcessedProject[];
  activeVersionIdx: number;
  onSelectVersion: (index: number) => void;
  onRegenerate: (feedbackText: string) => void;
}

export const FeedbackPanel: React.FC<FeedbackPanelProps> = ({
  versions,
  activeVersionIdx,
  onSelectVersion,
  onRegenerate,
}) => {
  const [feedbackText, setFeedbackText] = useState('');
  const [selectedChipIds, setSelectedChipIds] = useState<string[]>([]);

  const activeVersion = versions[activeVersionIdx];

  const toggleChip = (chipId: string) => {
    setSelectedChipIds((prev) =>
      prev.includes(chipId)
        ? prev.filter((id) => id !== chipId)
        : [...prev, chipId]
    );
  };

  const buildCombinedPrompt = (): string => {
    const chipPrompts = QUICK_FEEDBACK_CHIPS.filter((c) =>
      selectedChipIds.includes(c.id)
    ).map((c) => c.prompt);
    return [...chipPrompts, feedbackText.trim()].filter(Boolean).join(', ');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const combined = buildCombinedPrompt();
    onRegenerate(combined);
    setFeedbackText('');
    setSelectedChipIds([]);
  };

  const handleQuickAlternate = () => {
    onRegenerate('');
    setFeedbackText('');
    setSelectedChipIds([]);
  };

  const hasFeedback =
    feedbackText.trim().length > 0 || selectedChipIds.length > 0;

  return (
    <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
      {/* Version History Strip + Changelog */}
      <div className="flex flex-col gap-2.5 pb-4 border-b border-zinc-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-violet-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Edit Versions
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {versions.map((v, idx) => {
              const isActive = idx === activeVersionIdx;
              return (
                <button
                  key={v.edl.version}
                  type="button"
                  onClick={() => onSelectVersion(idx)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all border ${
                    isActive
                      ? 'bg-violet-600 border-violet-500 text-white shadow-sm shadow-violet-950/60'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                  }`}
                >
                  v{v.edl.version}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Version Changelog */}
        {activeVersion?.edl.changelog && (
          <div className="px-3.5 py-2.5 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-start gap-2 text-xs">
            <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {activeVersion.edl.feedbackNote && (
                <p className="text-zinc-400">
                  Your note:{' '}
                  <span className="text-zinc-200 italic">
                    &ldquo;{activeVersion.edl.feedbackNote}&rdquo;
                  </span>
                </p>
              )}
              <p className="text-violet-200 font-medium">
                v{activeVersion.edl.version}: {activeVersion.edl.changelog}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Feedback Form */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <label
            htmlFor="feedback-input"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-100"
          >
            <MessageSquareText className="w-4 h-4 text-fuchsia-400" />
            Not happy with this take? Tell us what to change
          </label>
          <span className="text-[11px] text-zinc-500">
            Instant (&lt;1s) • Uses cached audio &amp; transcript
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="feedback-input"
            type="text"
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
            placeholder='e.g. "Too many zooms, make captions bigger and centered, keep natural pauses"'
            className="flex-1 px-4 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-violet-500 focus:ring-1 focus:ring-violet-500/40 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-all"
          />

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={!hasFeedback}
              className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                hasFeedback
                  ? 'bg-violet-600 hover:bg-violet-500 text-white shadow-md shadow-violet-950/40'
                  : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
              }`}
            >
              <Wand2 className="w-4 h-4" />
              Regenerate
            </button>

            <button
              type="button"
              onClick={handleQuickAlternate}
              title="Generate a fresh alternate creative take"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-medium bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="hidden md:inline">Alternate Take</span>
            </button>
          </div>
        </div>

        {/* Quick-Tap Feedback Chips */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {QUICK_FEEDBACK_CHIPS.map((chip) => {
            const selected = selectedChipIds.includes(chip.id);
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => toggleChip(chip.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                  selected
                    ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                    : 'bg-zinc-950/80 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                }`}
              >
                {selected ? `✓ ${chip.label}` : `+ ${chip.label}`}
              </button>
            );
          })}
        </div>
      </form>
    </div>
  );
};
