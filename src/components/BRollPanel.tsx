import React, { useRef, useState } from 'react';
import {
  Film,
  Upload,
  Sparkles,
  Trash2,
  Loader2,
  KeyRound,
  AlertCircle,
} from 'lucide-react';
import type {
  BRollAsset,
  BRollCue,
  BRollPlacementStyle,
  CaptionPhrase,
} from '../types/edl';
import {
  extractTopicKeywords,
  fetchPexelsStockBRoll,
  scheduleBRollCues,
} from '../engine/brollEngine';
import { formatTime } from '../engine/edlUtils';

const PEXELS_KEY_STORAGE = 'autocut-pexels-api-key';

interface BRollPanelProps {
  captions: CaptionPhrase[];
  totalDurationSec: number;
  brollCues: BRollCue[];
  brollStyle: BRollPlacementStyle;
  onUpdateCues: (cues: BRollCue[]) => void;
  onChangeStyle: (style: BRollPlacementStyle) => void;
}

export const BRollPanel: React.FC<BRollPanelProps> = ({
  captions,
  totalDurationSec,
  brollCues,
  brollStyle,
  onUpdateCues,
  onChangeStyle,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [assets, setAssets] = useState<BRollAsset[]>([]);
  const [pexelsKey, setPexelsKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(PEXELS_KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [showPexelsBox, setShowPexelsBox] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const rebuildSchedule = (
    nextAssets: BRollAsset[],
    style: BRollPlacementStyle
  ) => {
    setAssets(nextAssets);
    const cues = scheduleBRollCues(
      nextAssets,
      captions,
      totalDurationSec,
      style
    );
    onUpdateCues(cues);
  };

  const handleUploadLocalBRoll = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: BRollAsset[] = Array.from(files)
      .filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
      .map((f, idx) => {
        const cleanName = f.name.replace(/\.[^.]+$/, '');
        const keywords = cleanName
          .split(/[\s_-]+/)
          .map((w) => w.toLowerCase())
          .filter((w) => w.length >= 3);
        return {
          id: `local-broll-${Date.now()}-${idx}`,
          kind: f.type.startsWith('video/') ? 'video' : 'image',
          name: cleanName,
          url: URL.createObjectURL(f),
          keywords,
        };
      });

    if (added.length === 0) return;
    rebuildSchedule([...assets, ...added], brollStyle);
  };

  const handleStyleToggle = (nextStyle: BRollPlacementStyle) => {
    onChangeStyle(nextStyle);
    if (brollCues.length > 0) {
      onUpdateCues(brollCues.map((c) => ({ ...c, style: nextStyle })));
    }
  };

  const handleFetchPexels = async () => {
    if (!pexelsKey.trim()) return;
    setFetchError(null);
    setIsFetching(true);
    try {
      try {
        window.localStorage.setItem(PEXELS_KEY_STORAGE, pexelsKey.trim());
      } catch {
        // ignore
      }
      const topicHits = extractTopicKeywords(captions, 4);
      const keywords =
        topicHits.length > 0
          ? topicHits.map((h) => h.keyword)
          : ['workspace', 'technology', 'coding', 'studio'];
      const fetched = await fetchPexelsStockBRoll(pexelsKey, keywords);
      if (fetched.length === 0) {
        setFetchError('No stock B-roll photos matched — try uploading local B-roll clips.');
      } else {
        rebuildSchedule([...assets, ...fetched], brollStyle);
        setShowPexelsBox(false);
      }
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Failed to fetch Pexels B-Roll.'
      );
    } finally {
      setIsFetching(false);
    }
  };

  return (
    <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center">
            <Film className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              Auto B-Roll Overlay ({brollCues.length} active)
            </h3>
            <p className="text-[11px] text-zinc-400">
              Drop local photos/video clips or auto-match free Pexels stock to
              spoken topics
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleStyleToggle('pip-card')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
              brollStyle === 'pip-card'
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400'
            }`}
          >
            Floating Card
          </button>
          <button
            type="button"
            onClick={() => handleStyleToggle('fullscreen-fade')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
              brollStyle === 'fullscreen-fade'
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400'
            }`}
          >
            Full-Screen Dissolve
          </button>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,video/mp4,video/webm,video/quicktime"
          onChange={(e) => {
            handleUploadLocalBRoll(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload Local B-Roll (Photos / Videos)
        </button>

        <button
          type="button"
          onClick={() => setShowPexelsBox((s) => !s)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          Auto-Fetch Free Stock (Pexels API)
        </button>
      </div>

      {/* Optional Free Pexels API Key Box */}
      {showPexelsBox && (
        <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 flex flex-col gap-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <KeyRound className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={pexelsKey}
                onChange={(e) => setPexelsKey(e.target.value)}
                placeholder="Paste your free Pexels API key (pexels.com/api)"
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 focus:border-emerald-500 text-xs text-zinc-100 outline-none"
              />
            </div>
            <button
              type="button"
              disabled={!pexelsKey.trim() || isFetching}
              onClick={handleFetchPexels}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white shrink-0"
            >
              {isFetching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {isFetching ? 'Fetching...' : 'Match & Insert Stock'}
            </button>
          </div>
          {fetchError && (
            <p className="text-[11px] text-rose-400 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              {fetchError}
            </p>
          )}
        </div>
      )}

      {/* Active B-Roll Cue Pills */}
      {brollCues.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {brollCues.map((cue) => (
            <div
              key={cue.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-950 border border-emerald-500/30 text-xs text-zinc-200"
            >
              <span className="font-mono text-emerald-300">
                {formatTime(cue.outputStart)}–{formatTime(cue.outputEnd)}
              </span>
              <span className="truncate max-w-[140px] font-medium">
                {cue.label}
              </span>
              {cue.matchedKeyword && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                  &ldquo;{cue.matchedKeyword}&rdquo;
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  onUpdateCues(brollCues.filter((c) => c.id !== cue.id))
                }
                className="text-zinc-500 hover:text-rose-400"
                title="Remove B-Roll cue"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
