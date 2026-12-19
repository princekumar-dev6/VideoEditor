import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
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
    <div className="w-full max-w-3xl flex flex-col items-center text-center gap-8">
      {/* Step Pill & Editorial Headline */}
      <div className="flex flex-col items-center gap-4">
        <div className="inline-flex items-center gap-1 px-4 py-1 rounded-full bg-surface-container-low border border-outline-variant">
          <span
            className="material-symbols-outlined text-[16px] text-primary"
            aria-hidden="true"
          >
            auto_awesome
          </span>
          <span className="font-label text-label-md text-on-surface-variant">
            Step 1 of 2 • 100% Free &amp; Local in Browser
          </span>
        </div>

        <h1 className="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface text-balance">
          Upload Raw Video. Trim, Customize &amp; Auto-Edit.
        </h1>

        <p className="font-body text-body-lg text-on-surface-variant text-pretty max-w-2xl">
          Upload 1 or multiple videos (up to 30 minutes). Next, split &amp;
          remove unwanted parts, choose chapters, background music,
          Movie/Podcast voice polish, and channel intro—then let AI edit.
        </p>
      </div>

      {/* Tactile Studio Dropzone */}
      <section aria-label="Video upload dropzone" className="w-full max-w-2xl">
        <label
          htmlFor="raw-video-input"
          id="dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            if (!isLoadingFiles) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!isLoadingFiles) handleFiles(e.dataTransfer.files);
          }}
          className={`group relative flex flex-col items-center justify-center gap-4 p-12 rounded-md border border-dashed transition-colors duration-state-change ease-state-change ${
            isLoadingFiles
              ? 'cursor-wait border-outline bg-surface-container-lowest opacity-90'
              : isDragging
                ? 'cursor-pointer border-primary bg-surface-container-low'
                : 'cursor-pointer border-outline bg-surface-container-lowest hover:border-primary'
          }`}
        >
          {/* Subtle viewfinder corner ticks */}
          <span
            className={`pointer-events-none absolute top-2 left-2 w-3 h-3 border-t border-l transition-colors duration-state-change ${
              isDragging
                ? 'border-primary'
                : 'border-outline-variant group-hover:border-primary'
            }`}
            aria-hidden="true"
          />
          <span
            className={`pointer-events-none absolute top-2 right-2 w-3 h-3 border-t border-r transition-colors duration-state-change ${
              isDragging
                ? 'border-primary'
                : 'border-outline-variant group-hover:border-primary'
            }`}
            aria-hidden="true"
          />
          <span
            className={`pointer-events-none absolute bottom-2 left-2 w-3 h-3 border-b border-l transition-colors duration-state-change ${
              isDragging
                ? 'border-primary'
                : 'border-outline-variant group-hover:border-primary'
            }`}
            aria-hidden="true"
          />
          <span
            className={`pointer-events-none absolute bottom-2 right-2 w-3 h-3 border-b border-r transition-colors duration-state-change ${
              isDragging
                ? 'border-primary'
                : 'border-outline-variant group-hover:border-primary'
            }`}
            aria-hidden="true"
          />

          <input
            id="raw-video-input"
            type="file"
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv,.m4v"
            multiple
            disabled={isLoadingFiles}
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
            className="sr-only"
          />

          <div
            className={`w-14 h-14 rounded-md text-on-primary-container flex items-center justify-center transition-colors duration-state-change ease-state-change ${
              isDragging
                ? 'bg-primary'
                : 'bg-primary-container group-hover:bg-primary'
            }`}
          >
            {isLoadingFiles ? (
              <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
            ) : (
              <span
                className="material-symbols-outlined text-[28px]"
                aria-hidden="true"
              >
                upload
              </span>
            )}
          </div>

          <div className="flex flex-col items-center gap-1">
            <span className="font-headline text-headline-sm text-on-surface">
              {isLoadingFiles
                ? 'Loading video metadata locally...'
                : 'Drag & drop 1 or multiple raw videos here'}
            </span>
            <span className="font-body text-body-md text-on-surface-variant">
              or click to browse • MP4, MOV, WebM • Up to 30 min (processed in
              smooth parts)
            </span>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <span
              className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-sm bg-surface-container-high text-on-surface border font-label transition-colors duration-state-change ease-state-change ${
                isDragging
                  ? 'border-primary'
                  : 'border-outline-variant group-hover:border-primary'
              }`}
            >
              <span
                className="material-symbols-outlined text-[18px] text-primary"
                aria-hidden="true"
              >
                folder_open
              </span>
              <span className="text-label-lg">
                {isLoadingFiles ? 'Inspecting Videos...' : 'Browse Local Files'}
              </span>
            </span>
          </div>
        </label>

        {/* Error Alert */}
        {errorMessage && (
          <div
            role="alert"
            className="w-full mt-4 px-4 py-2 rounded-sm bg-error-container/35 border border-error/40 text-error text-body-md text-left flex items-start gap-2"
          >
            <span
              className="material-symbols-outlined text-[18px] text-error shrink-0 mt-0.5"
              aria-hidden="true"
            >
              error
            </span>
            <span>{errorMessage}</span>
          </div>
        )}
      </section>

      {/* Trust & Hardware Readiness Row */}
      <div className="flex flex-wrap items-center justify-center gap-4">
        <div className="inline-flex items-center gap-1 px-4 py-1 rounded-full bg-surface-container-low border border-outline-variant">
          <span
            className="material-symbols-outlined text-[16px] text-secondary"
            aria-hidden="true"
          >
            verified_user
          </span>
          <span className="font-label text-label-md text-on-surface-variant">
            Private: video never leaves your device
          </span>
        </div>

        <div className="inline-flex items-center gap-1 px-4 py-1 rounded-full bg-surface-container-low border border-outline-variant">
          <span
            className={`material-symbols-outlined text-[16px] ${
              capabilities.hasWebCodecs ? 'text-primary' : 'text-outline'
            }`}
            aria-hidden="true"
          >
            bolt
          </span>
          <span className="font-label text-label-md text-on-surface-variant">
            {capabilities.hasWebCodecs
              ? 'WebCodecs GPU acceleration ready'
              : 'WebCodecs unavailable (Chrome/Edge/Safari recommended)'}
          </span>
        </div>

        <div className="inline-flex items-center gap-1 px-4 py-1 rounded-full bg-surface-container-low border border-outline-variant">
          <span
            className="material-symbols-outlined text-[16px] text-tertiary"
            aria-hidden="true"
          >
            movie_filter
          </span>
          <span className="font-label text-label-md text-on-surface-variant">
            No watermark • Free forever
          </span>
        </div>
      </div>
    </div>
  );
};
