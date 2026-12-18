import React, { useRef, useState } from 'react';
import {
  Upload,
  Sparkles,
  ShieldCheck,
  Zap,
  Film,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type { BrowserCapabilities } from '../types/edl';

interface DropzoneViewProps {
  capabilities: BrowserCapabilities;
  isLoadingFiles: boolean;
  errorMessage: string | null;
  onFilesUploaded: (files: File[]) => void;
}

export const DropzoneView: React.FC<DropzoneViewProps> = ({
  capabilities,
  isLoadingFiles,
  errorMessage,
  onFilesUploaded,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const valid = Array.from(list).filter(
      (f) =>
        f.size > 0 &&
        (f.type.startsWith('video/') ||
          /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name))
    );
    if (valid.length > 0) {
      onFilesUploaded(valid);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col items-center">
      {/* Hero */}
      <div className="text-center mb-8">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/10 border border-violet-500/20 text-violet-300 text-xs font-medium mb-4">
          <Sparkles className="w-3.5 h-3.5" />
          <span>Step 1 of 2 • 100% Free &amp; Local in Browser</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Upload Raw Video. Trim, Customize &amp; Auto-Edit.
        </h1>
        <p className="mt-3 text-zinc-400 text-sm sm:text-base max-w-lg mx-auto">
          Upload 1 or multiple videos (up to{' '}
          <span className="text-zinc-200 font-medium">30 minutes</span>). Next,
          split &amp; remove unwanted parts, choose chapters, background music,
          Movie/Podcast voice polish, and channel intro—then let AI edit!
        </p>
      </div>

      {/* Dropzone Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => !isLoadingFiles && inputRef.current?.click()}
        className={`w-full rounded-2xl border-2 border-dashed p-12 sm:p-14 text-center cursor-pointer transition-all ${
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
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />

        <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-violet-950/50 mb-4">
          {isLoadingFiles ? (
            <Loader2 className="w-8 h-8 text-white animate-spin" />
          ) : (
            <Upload className="w-8 h-8 text-white" />
          )}
        </div>

        <p className="text-lg font-semibold text-zinc-100">
          {isLoadingFiles
            ? 'Loading video metadata locally...'
            : 'Drag & drop 1 or multiple raw videos here'}
        </p>
        <p className="mt-1.5 text-sm text-zinc-400">
          or click to browse • MP4, MOV, WebM • Up to 30 min (processed in smooth
          parts)
        </p>
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div className="w-full mt-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Trust Bar */}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-zinc-500">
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
