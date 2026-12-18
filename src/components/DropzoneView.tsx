import React, { useRef, useState } from 'react';
import {
  Upload,
  Sparkles,
  ShieldCheck,
  Zap,
  Film,
  AlertCircle,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Tv,
  Play,
  Captions,
  SplitSquareHorizontal,
} from 'lucide-react';
import type {
  AspectRatioOption,
  BrowserCapabilities,
  ChannelBranding,
  EditVibe,
  SpeechLanguageMode,
} from '../types/edl';
import { INTRO_ANIMATION_STYLES } from '../engine/introAndChapterRenderer';

interface DropzoneViewProps {
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  languageMode: SpeechLanguageMode;
  captionsEnabled: boolean;
  autoChaptersEnabled: boolean;
  channelBranding: ChannelBranding;
  capabilities: BrowserCapabilities;
  errorMessage: string | null;
  onChangeVibe: (vibe: EditVibe) => void;
  onChangeAspectRatio: (ar: AspectRatioOption) => void;
  onChangeLanguageMode: (mode: SpeechLanguageMode) => void;
  onChangeCaptionsEnabled: (enabled: boolean) => void;
  onChangeAutoChaptersEnabled: (enabled: boolean) => void;
  onChangeChannelBranding: (branding: ChannelBranding) => void;
  onStartEditing: (files: File[]) => void;
}

const VIBES: Array<{ id: EditVibe; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto', hint: 'Balanced cuts & zooms' },
  { id: 'energetic', label: 'Energetic', hint: 'Fast Reels/Shorts pacing' },
  { id: 'minimal', label: 'Minimal', hint: 'Clean cuts, no zooms' },
  { id: 'cinematic', label: 'Cinematic', hint: 'Smoother breathing room' },
  { id: 'podcast', label: 'Podcast', hint: 'Natural pauses preserved' },
];

const ASPECT_RATIOS: Array<{ id: AspectRatioOption; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16 Vertical' },
  { id: '1:1', label: '1:1 Square' },
  { id: '16:9', label: '16:9 Wide' },
];

const LANGUAGE_MODES: Array<{
  id: SpeechLanguageMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'hi-to-en',
    label: 'Hindi → English',
    hint: 'Speak Hindi or Hinglish, get English captions',
  },
  {
    id: 'auto-to-en',
    label: 'Any Language → English',
    hint: 'Auto-detect language & translate to English',
  },
  {
    id: 'en',
    label: 'English Only (Fastest)',
    hint: 'Fastest model when speaking English',
  },
];

export const DropzoneView: React.FC<DropzoneViewProps> = ({
  vibe,
  aspectRatio,
  languageMode,
  captionsEnabled,
  autoChaptersEnabled,
  channelBranding,
  capabilities,
  errorMessage,
  onChangeVibe,
  onChangeAspectRatio,
  onChangeLanguageMode,
  onChangeCaptionsEnabled,
  onChangeAutoChaptersEnabled,
  onChangeChannelBranding,
  onStartEditing,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming).filter(
      (f) => f.size > 0 && (f.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name))
    );
    if (arr.length === 0) return;
    setQueuedFiles((prev) => [...prev, ...arr]);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const moveClip = (idx: number, dir: -1 | 1) => {
    setQueuedFiles((prev) => {
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const removeClip = (idx: number) => {
    setQueuedFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col items-center">
      {/* Hero */}
      <div className="text-center mb-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/10 border border-violet-500/20 text-violet-300 text-xs font-medium mb-3">
          <Sparkles className="w-3.5 h-3.5" />
          <span>100% Free • Runs Locally in Your Browser</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Drop Raw Footage. Get Publish-Ready Video.
        </h1>
        <p className="mt-2.5 text-zinc-400 text-sm sm:text-base max-w-lg mx-auto">
          Merge clips, remove traffic/horn noise, add animated channel intros &amp;
          chapter dividers, and generate captions—up to{' '}
          <span className="text-zinc-200 font-medium">5 minutes total</span>.
        </p>
      </div>

      {/* Dropzone Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`w-full rounded-2xl border-2 border-dashed p-8 sm:p-9 text-center cursor-pointer transition-all ${
          isDragging
            ? 'border-violet-400 bg-violet-500/10 scale-[1.01]'
            : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700 hover:bg-zinc-900/80'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv"
          onChange={(e) => {
            if (e.target.files?.length) {
              addFiles(e.target.files);
              e.target.value = '';
            }
          }}
          className="hidden"
        />

        <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-violet-950/50 mb-3">
          <Upload className="w-6 h-6 text-white" />
        </div>

        <p className="text-base font-semibold text-zinc-100">
          {queuedFiles.length > 0
            ? 'Drop or click to add more clips to merge'
            : 'Drag & drop 1 or multiple raw videos here'}
        </p>
        <p className="mt-1 text-xs text-zinc-400">
          MP4, MOV, WebM • Merge multiple clips seamlessly • Up to 5 min total
        </p>
      </div>

      {/* Multi-Video Merge Queue */}
      {queuedFiles.length > 0 && (
        <div className="w-full mt-4 p-4 rounded-2xl bg-zinc-900/80 border border-violet-500/30 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-violet-300">
              {queuedFiles.length === 1
                ? '1 Video Ready'
                : `${queuedFiles.length} Videos Queued to Merge (In Order)`}
            </span>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Clip
            </button>
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {queuedFiles.map((file, idx) => (
              <div
                key={`${file.name}-${file.size}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-zinc-950/80 border border-zinc-800 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-5 h-5 rounded-md bg-violet-600/20 text-violet-300 font-semibold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="truncate text-zinc-200 font-medium">
                    {file.name}
                  </span>
                  <span className="text-zinc-500 shrink-0">
                    ({(file.size / (1024 * 1024)).toFixed(1)} MB)
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {queuedFiles.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => moveClip(idx, -1)}
                        disabled={idx === 0}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveClip(idx, 1)}
                        disabled={idx === queuedFiles.length - 1}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => removeClip(idx)}
                    className="p-1 rounded hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300"
                    title="Remove clip"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onStartEditing(queuedFiles)}
            className="w-full py-3 rounded-xl text-sm font-semibold bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white shadow-lg shadow-violet-950/50 inline-flex items-center justify-center gap-2 transition-all"
          >
            <Play className="w-4 h-4 fill-current" />
            {queuedFiles.length > 1
              ? `Merge & Auto-Edit ${queuedFiles.length} Videos`
              : 'Auto-Edit Video Now'}
          </button>
        </div>
      )}

      {/* Error Alert */}
      {errorMessage && (
        <div className="w-full mt-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Studio Settings Card */}
      <div className="w-full mt-5 p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800/80 flex flex-col gap-5">
        {/* Channel Intro Branding (Screenshot 1 & 2 Inspired) */}
        <div className="space-y-2.5 pb-4 border-b border-zinc-800/80">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
              <Tv className="w-3.5 h-3.5 text-fuchsia-400" />
              Channel Intro Animation (Optional)
            </label>
            <span className="text-[11px] text-zinc-500">
              Plays before video starts
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={channelBranding.channelName}
              onChange={(e) =>
                onChangeChannelBranding({
                  ...channelBranding,
                  channelName: e.target.value,
                })
              }
              placeholder="Channel Name (e.g. MOSH)"
              className="px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
            <input
              type="text"
              value={channelBranding.tagline}
              onChange={(e) =>
                onChangeChannelBranding({
                  ...channelBranding,
                  tagline: e.target.value,
                })
              }
              placeholder="Tagline (e.g. CODING MADE SIMPLE)"
              className="px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {INTRO_ANIMATION_STYLES.map((style) => {
              const active = channelBranding.introStyle === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  title={style.hint}
                  onClick={() =>
                    onChangeChannelBranding({
                      ...channelBranding,
                      introStyle: style.id,
                    })
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-all ${
                    active
                      ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                      : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {style.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Captions ON/OFF + Language + Auto-Chapters */}
        <div className="space-y-3 pb-4 border-b border-zinc-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChangeCaptionsEnabled(!captionsEnabled)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                  captionsEnabled
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Captions className="w-3.5 h-3.5" />
                Captions: {captionsEnabled ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangeAutoChaptersEnabled(!autoChaptersEnabled)
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                  autoChaptersEnabled
                    ? 'bg-amber-500/15 border-amber-400/70 text-amber-200'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
                title="Automatically divide video into animated parts with bold title cards"
              >
                <SplitSquareHorizontal className="w-3.5 h-3.5" />
                Auto Parts/Chapters: {autoChaptersEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {captionsEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {LANGUAGE_MODES.map((lang) => {
                const active = languageMode === lang.id;
                return (
                  <button
                    key={lang.id}
                    type="button"
                    title={lang.hint}
                    onClick={() => onChangeLanguageMode(lang.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-medium transition-all border ${
                      active
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                    }`}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Vibe & Output Format */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Edit Vibe
            </label>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {VIBES.map((item) => {
                const active = vibe === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeVibe(item.id)}
                    title={item.hint}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all border ${
                      active
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Output Format
            </label>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ASPECT_RATIOS.map((ar) => {
                const active = aspectRatio === ar.id;
                return (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => onChangeAspectRatio(ar.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all border ${
                      active
                        ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                        : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {ar.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Hardware & Privacy Trust Bar */}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          Private: video never leaves your device
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Zap
            className={`w-3.5 h-3.5 ${
              capabilities.hasWebCodecs ? 'text-amber-400' : 'text-zinc-500'
            }`}
          />
          {capabilities.hasWebCodecs
            ? 'WebCodecs GPU acceleration ready'
            : 'WebCodecs unavailable (Chrome/Edge/Safari recommended)'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5 text-violet-400" />
          No watermark • Free forever
        </span>
      </div>
    </div>
  );
};
