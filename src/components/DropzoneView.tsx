import React, { useRef, useState } from 'react';
import {
  Upload,
  Sparkles,
  ShieldCheck,
  Zap,
  Film,
  AlertCircle,
} from 'lucide-react';
import type {
  AspectRatioOption,
  BrowserCapabilities,
  EditVibe,
  SpeechLanguageMode,
} from '../types/edl';

interface DropzoneViewProps {
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  languageMode: SpeechLanguageMode;
  capabilities: BrowserCapabilities;
  errorMessage: string | null;
  onChangeVibe: (vibe: EditVibe) => void;
  onChangeAspectRatio: (ar: AspectRatioOption) => void;
  onChangeLanguageMode: (mode: SpeechLanguageMode) => void;
  onSelectFile: (file: File) => void;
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
    label: 'Hindi → English Captions',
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
  capabilities,
  errorMessage,
  onChangeVibe,
  onChangeAspectRatio,
  onChangeLanguageMode,
  onSelectFile,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectFile(file);
  };

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col items-center">
      {/* Hero */}
      <div className="text-center mb-8">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/10 border border-violet-500/20 text-violet-300 text-xs font-medium mb-4">
          <Sparkles className="w-3.5 h-3.5" />
          <span>100% Free • Runs Locally in Your Browser</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Drop Raw Footage. Get Publish-Ready Video.
        </h1>
        <p className="mt-3 text-zinc-400 text-sm sm:text-base max-w-lg mx-auto">
          Auto noise cancellation, -14 LUFS voice polish, smart silence cuts, and
          instant preview—with zero upload wait. Supports videos up to{' '}
          <span className="text-zinc-200 font-medium">5 minutes</span>.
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
        className={`w-full rounded-2xl border-2 border-dashed p-10 sm:p-12 text-center cursor-pointer transition-all ${
          isDragging
            ? 'border-violet-400 bg-violet-500/10 scale-[1.01]'
            : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700 hover:bg-zinc-900/80'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectFile(file);
          }}
          className="hidden"
        />

        <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-violet-950/50 mb-4">
          <Upload className="w-7 h-7 text-white" />
        </div>

        <p className="text-base sm:text-lg font-semibold text-zinc-100">
          Drag & drop your raw video here
        </p>
        <p className="mt-1 text-sm text-zinc-400">
          or click to browse • MP4, MOV, WebM • Up to 5 min (1080p)
        </p>
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div className="w-full mt-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Minimalist Vibe & Aspect Ratio Controls */}
      <div className="w-full mt-6 p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800/80 flex flex-col gap-4">
        <div>
          <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
            Edit Vibe
          </label>
          <div className="mt-2 grid grid-cols-2 sm:grid-cols-5 gap-2">
            {VIBES.map((item) => {
              const active = vibe === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeVibe(item.id)}
                  title={item.hint}
                  className={`px-3 py-2 rounded-xl text-xs font-medium transition-all border ${
                    active
                      ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                      : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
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
            Spoken Language &amp; Captions
          </label>
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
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
        </div>

        <div>
          <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
            Output Format
          </label>
          <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {ASPECT_RATIOS.map((ar) => {
              const active = aspectRatio === ar.id;
              return (
                <button
                  key={ar.id}
                  type="button"
                  onClick={() => onChangeAspectRatio(ar.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-medium transition-all border ${
                    active
                      ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                      : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                  }`}
                >
                  {ar.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Hardware & Privacy Trust Bar */}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-zinc-500">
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
