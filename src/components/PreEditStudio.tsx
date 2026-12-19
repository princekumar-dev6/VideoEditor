import React, { useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  AspectRatioOption,
  ChannelBranding,
  ColorGradePreset,
  CustomChapter,
  EditVibe,
  MusicMood,
  ScreenStudioSettings,
  SpeechLanguageMode,
  TrimmedClipRange,
  VideoMetadata,
  VoiceProfile,
} from '../types/edl';
import { AUDIO_LIBRARY_TRACKS } from '../engine/audioLibrary';
import { COLOR_GRADE_PRESETS } from '../engine/visualEffects';
import { INTRO_ANIMATION_STYLES } from '../engine/introAndChapterRenderer';
import { WALLPAPER_PRESETS } from '../engine/screenStudioRenderer';
import {
  BRAND_COLOR_PALETTES,
  resizeLogoFileToDataUrl,
} from '../engine/brandKitStore';
import { BrandIntroPreview } from './BrandIntroPreview';
import { extractMonoAudioFromVideo } from '../engine/audioExtractor';
import { encodeMonoPcmToWavBlob } from '../engine/wavEncoder';
import { formatTime } from '../engine/edlUtils';

export interface StagedClip {
  file: File;
  url: string;
  metadata: VideoMetadata;
}

type InspectorTab = 'audio' | 'brand' | 'captions';

interface PreEditStudioProps {
  stagedClips: StagedClip[];
  ranges: TrimmedClipRange[];
  customChapters: CustomChapter[];
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  languageMode: SpeechLanguageMode;
  captionsEnabled: boolean;
  autoChaptersEnabled: boolean;
  musicMood: MusicMood;
  voiceProfile: VoiceProfile;
  colorGrade: ColorGradePreset;
  channelBranding: ChannelBranding;
  screenStudio: ScreenStudioSettings;
  customAudioFile: File | null;
  errorMessage?: string | null;
  onBackToUpload: () => void;
  onChangeCustomAudioFile: (file: File | null) => void;
  onChangeRanges: (ranges: TrimmedClipRange[]) => void;
  onChangeCustomChapters: (chapters: CustomChapter[]) => void;
  onAddMoreFiles: (files: File[]) => void;
  onChangeVibe: (v: EditVibe) => void;
  onChangeAspectRatio: (ar: AspectRatioOption) => void;
  onChangeLanguageMode: (m: SpeechLanguageMode) => void;
  onChangeCaptionsEnabled: (v: boolean) => void;
  onChangeAutoChaptersEnabled: (v: boolean) => void;
  onChangeMusicMood: (m: MusicMood) => void;
  onChangeVoiceProfile: (p: VoiceProfile) => void;
  onChangeColorGrade: (c: ColorGradePreset) => void;
  onChangeChannelBranding: (b: ChannelBranding) => void;
  onChangeScreenStudio: (s: ScreenStudioSettings) => void;
  onStartAutoEdit: () => void;
}

const VOICE_PROFILES: Array<{ id: VoiceProfile; label: string; hint: string }> = [
  {
    id: 'studio-podcast',
    label: 'Podcast Studio (Rich & Crisp)',
    hint: 'Warm chest bass + de-mud + crisp vocal clarity (SM7B style)',
  },
  {
    id: 'movie-warm',
    label: 'Movie Narrator (Deep Warm)',
    hint: 'Deep cinematic vocal resonance with analog warmth',
  },
  {
    id: 'natural-clean',
    label: 'Natural Clean',
    hint: 'Traffic/horn removal + loudness leveling only',
  },
];

const VIBES: Array<{ id: EditVibe; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'energetic', label: 'Energetic' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'podcast', label: 'Podcast' },
];

const ASPECT_RATIOS: Array<{ id: AspectRatioOption; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16 Vertical' },
  { id: '1:1', label: '1:1 Square' },
  { id: '16:9', label: '16:9 Wide' },
];

const LANGUAGE_MODES: Array<{ id: SpeechLanguageMode; label: string }> = [
  { id: 'hi-to-en', label: 'Hindi → English' },
  { id: 'auto-to-en', label: 'Any Language → English' },
  { id: 'en', label: 'English Only (Fastest)' },
];

export const PreEditStudio: React.FC<PreEditStudioProps> = ({
  stagedClips,
  ranges,
  customChapters,
  vibe,
  aspectRatio,
  languageMode,
  captionsEnabled,
  autoChaptersEnabled,
  musicMood,
  voiceProfile,
  colorGrade,
  channelBranding,
  screenStudio,
  customAudioFile,
  errorMessage,
  onBackToUpload,
  onChangeCustomAudioFile,
  onChangeRanges,
  onChangeCustomChapters,
  onAddMoreFiles,
  onChangeVibe,
  onChangeAspectRatio,
  onChangeLanguageMode,
  onChangeCaptionsEnabled,
  onChangeAutoChaptersEnabled,
  onChangeMusicMood,
  onChangeVoiceProfile,
  onChangeColorGrade,
  onChangeChannelBranding,
  onChangeScreenStudio,
  onStartAutoEdit,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const customAudioInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<InspectorTab>('audio');
  const [isExtractingWav, setIsExtractingWav] = useState(false);
  const [scrubberHover, setScrubberHover] = useState<{
    percent: number;
    timeSec: number;
  } | null>(null);

  const [selectedRangeId, setSelectedRangeId] = useState<string>(
    ranges[0]?.id ?? ''
  );
  const [playheadSec, setPlayheadSec] = useState<number>(
    ranges[0]?.startSec ?? 0
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [chapterTitleInput, setChapterTitleInput] = useState<string>('');
  const [chapterTimeSec, setChapterTimeSec] = useState<number>(0);
  const [chapterTimeText, setChapterTimeText] = useState<string>('0:00');

  const activeRange = useMemo(
    () => ranges.find((r) => r.id === selectedRangeId) ?? ranges[0],
    [ranges, selectedRangeId]
  );

  const activeClip = activeRange
    ? stagedClips[activeRange.clipIndex] ?? stagedClips[0]
    : stagedClips[0];

  const keptRanges = useMemo(
    () => ranges.filter((r) => !r.excluded),
    [ranges]
  );

  const totalKeptSec = useMemo(
    () =>
      keptRanges.reduce(
        (acc, r) => acc + Math.max(0, r.endSec - r.startSec),
        0
      ),
    [keptRanges]
  );

  // Compute current combined timeline position (for placing custom chapters accurately)
  const currentCombinedSec = useMemo(() => {
    if (!activeRange || activeRange.excluded) return 0;
    let offset = 0;
    for (const r of keptRanges) {
      if (r.id === activeRange.id) {
        const clamped = Math.max(r.startSec, Math.min(r.endSec, playheadSec));
        return Math.round((offset + (clamped - r.startSec)) * 10) / 10;
      }
      offset += Math.max(0, r.endSec - r.startSec);
    }
    return 0;
  }, [activeRange, keptRanges, playheadSec]);

  const handleSelectRange = (r: TrimmedClipRange) => {
    setSelectedRangeId(r.id);
    setPlayheadSec(r.startSec);
    setIsPlaying(false);
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.currentTime = r.startSec;
    }
  };

  const handleTogglePlay = () => {
    const v = videoRef.current;
    if (!v || !activeRange) return;
    if (isPlaying) {
      v.pause();
      setIsPlaying(false);
    } else {
      if (
        v.currentTime < activeRange.startSec ||
        v.currentTime >= activeRange.endSec - 0.05
      ) {
        v.currentTime = activeRange.startSec;
      }
      v.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const parseTimestampInput = (raw: string): number | null => {
    const cleaned = raw.trim();
    if (!cleaned) return null;
    if (/^\d+(\.\d+)?$/.test(cleaned)) {
      return parseFloat(cleaned);
    }
    const parts = cleaned.split(':').map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  };

  const seekCombinedTimelineTo = (combinedSec: number) => {
    const clamped = Math.max(0, Math.min(totalKeptSec, combinedSec));
    let offset = 0;
    for (const r of keptRanges) {
      const dur = Math.max(0, r.endSec - r.startSec);
      if (
        clamped <= offset + dur + 0.01 ||
        r === keptRanges[keptRanges.length - 1]
      ) {
        const localTime = Math.min(
          r.endSec,
          r.startSec + Math.max(0, clamped - offset)
        );
        setSelectedRangeId(r.id);
        setPlayheadSec(localTime);
        if (videoRef.current) {
          videoRef.current.currentTime = localTime;
        }
        break;
      }
      offset += dur;
    }
  };

  const syncChapterTime = (sec: number, alsoSeekVideo = false) => {
    const clamped = Math.max(
      0,
      Math.min(totalKeptSec, Math.round(sec * 10) / 10)
    );
    setChapterTimeSec(clamped);
    setChapterTimeText(formatTime(clamped));
    if (alsoSeekVideo) {
      seekCombinedTimelineTo(clamped);
    }
  };

  const handleScrub = (val: number) => {
    setPlayheadSec(val);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
    }
    if (activeRange && !activeRange.excluded) {
      let offset = 0;
      for (const r of keptRanges) {
        if (r.id === activeRange.id) {
          const combined =
            Math.round((offset + Math.max(0, val - r.startSec)) * 10) / 10;
          setChapterTimeSec(combined);
          setChapterTimeText(formatTime(combined));
          break;
        }
        offset += Math.max(0, r.endSec - r.startSec);
      }
    }
  };

  const handleSplitAtPlayhead = () => {
    if (!activeRange) return;
    const minMargin = 0.5;
    if (
      playheadSec <= activeRange.startSec + minMargin ||
      playheadSec >= activeRange.endSec - minMargin
    ) {
      return;
    }

    const splitPoint = Math.round(playheadSec * 100) / 100;
    const partA: TrimmedClipRange = {
      ...activeRange,
      id: `${activeRange.id}-a-${Date.now()}`,
      endSec: splitPoint,
    };
    const partB: TrimmedClipRange = {
      ...activeRange,
      id: `${activeRange.id}-b-${Date.now()}`,
      startSec: splitPoint,
    };

    const next = ranges.flatMap((r) =>
      r.id === activeRange.id ? [partA, partB] : [r]
    );
    onChangeRanges(next);
    setSelectedRangeId(partB.id);
  };

  const handleToggleExclude = (id: string) => {
    onChangeRanges(
      ranges.map((r) => (r.id === id ? { ...r, excluded: !r.excluded } : r))
    );
  };

  const handleMoveRange = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= ranges.length) return;
    const copy = [...ranges];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    onChangeRanges(copy);
  };

  const handleAddChapter = (e: React.FormEvent) => {
    e.preventDefault();
    const title = chapterTitleInput.trim();
    if (!title) return;

    const parsed = parseTimestampInput(chapterTimeText);
    const finalSec = Math.max(
      0,
      Math.min(totalKeptSec, parsed !== null ? parsed : chapterTimeSec)
    );

    const next: CustomChapter = {
      id: `ch-${Date.now()}`,
      timeSec: Math.round(finalSec * 10) / 10,
      title,
    };
    onChangeCustomChapters(
      [...customChapters, next].sort((a, b) => a.timeSec - b.timeSec)
    );
    setChapterTitleInput('');
  };

  const handleDownloadSeparatedWav = async () => {
    if (keptRanges.length === 0 || isExtractingWav) return;
    setIsExtractingWav(true);
    try {
      const neededIndices = Array.from(
        new Set(keptRanges.map((r) => r.clipIndex))
      );
      const extractedByClip = new Map<
        number,
        { monoPcm: Float32Array; sampleRate: number }
      >();
      let sampleRate = 48000;
      for (const idx of neededIndices) {
        const clip = stagedClips[idx];
        if (!clip) continue;
        const ext = await extractMonoAudioFromVideo(clip.file);
        if (extractedByClip.size === 0) sampleRate = ext.sampleRate;
        extractedByClip.set(idx, ext);
      }

      let totalSamples = 0;
      const slices: Float32Array[] = [];
      for (const r of keptRanges) {
        const ext = extractedByClip.get(r.clipIndex);
        if (!ext) continue;
        const s0 = Math.max(0, Math.floor(r.startSec * ext.sampleRate));
        const s1 = Math.min(
          ext.monoPcm.length,
          Math.floor(r.endSec * ext.sampleRate)
        );
        const sl = ext.monoPcm.subarray(s0, Math.max(s0, s1));
        slices.push(sl);
        totalSamples += sl.length;
      }

      const combined = new Float32Array(totalSamples);
      let pos = 0;
      for (const sl of slices) {
        combined.set(sl, pos);
        pos += sl.length;
      }

      const wavBlob = encodeMonoPcmToWavBlob(combined, sampleRate);
      const url = URL.createObjectURL(wavBlob);
      const baseName = (stagedClips[0]?.metadata.fileName ?? 'video').replace(
        /\.[^.]+$/,
        ''
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}-separated-audio.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally {
      setIsExtractingWav(false);
    }
  };

  const canSplit =
    Boolean(activeRange) &&
    !activeRange.excluded &&
    playheadSec > activeRange.startSec + 0.5 &&
    playheadSec < activeRange.endSec - 0.5;

  const activeRangeDur = activeRange
    ? Math.max(0.01, activeRange.endSec - activeRange.startSec)
    : 1;
  const playheadPercent = activeRange
    ? Math.max(
        0,
        Math.min(100, ((playheadSec - activeRange.startSec) / activeRangeDur) * 100)
      )
    : 0;

  return (
    <div className="w-full min-h-screen flex flex-col bg-surface">
      {/* Sticky Studio Task Header */}
      <header className="sticky top-0 z-20 w-full border-b border-outline-variant bg-surface-container-low">
        <div className="max-w-[1360px] mx-auto px-6 py-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onBackToUpload}
              aria-label="Back to video upload"
              title="Back to video upload"
              className="inline-flex items-center justify-center w-9 h-9 rounded-sm bg-surface-container-high text-on-surface border border-outline-variant hover:bg-surface-container-highest transition-colors duration-state-change ease-state-change"
            >
              <span
                className="material-symbols-outlined text-[18px]"
                aria-hidden="true"
              >
                arrow_back
              </span>
            </button>

            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm uppercase text-primary">
                Step 2 of 2 • Pre-Edit Studio
              </span>
              <h1 className="font-headline text-headline-sm text-on-surface">
                Trim Unwanted Parts &amp; Pick Your Style
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1 px-4 py-1.5 rounded-sm bg-surface-container-lowest border border-outline-variant">
              <span
                className="material-symbols-outlined text-[16px] text-secondary"
                aria-hidden="true"
              >
                schedule
              </span>
              <span className="font-mono text-mono-md text-on-surface tabular-nums">
                {formatTime(totalKeptSec)} kept
              </span>
            </div>

            <button
              type="button"
              disabled={keptRanges.length === 0}
              onClick={onStartAutoEdit}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-sm bg-primary-container text-on-primary-container font-label hover:bg-primary disabled:opacity-40 transition-colors duration-state-change ease-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span
                className="material-symbols-outlined text-[18px]"
                aria-hidden="true"
              >
                auto_awesome
              </span>
              <span className="text-label-lg font-semibold">
                Start AI Auto-Edit ({formatTime(totalKeptSec)})
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Error Alert Banner */}
      {errorMessage && (
        <div className="w-full max-w-[1360px] mx-auto px-6 pt-4">
          <div
            role="alert"
            className="px-4 py-3 rounded-sm bg-error-container/35 border border-error/40 text-error text-body-md flex items-center gap-2"
          >
            <span
              className="material-symbols-outlined text-[18px] shrink-0"
              aria-hidden="true"
            >
              error
            </span>
            <span>{errorMessage}</span>
          </div>
        </div>
      )}

      {/* Main Split-Workspace Grid */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-6 items-start">
        {/* Left Column: Video Monitor, Timeline Parts & Chapters */}
        <div className="flex flex-col gap-6 min-w-0">
          {/* Video Preview Monitor & Scrubber */}
          <section
            aria-label="Video preview player"
            className="bg-surface-container-lowest border border-outline-variant rounded-md overflow-hidden"
          >
            <div className="relative aspect-video w-full bg-surface-dim overflow-hidden flex items-center justify-center">
              {activeClip && (
                <video
                  ref={videoRef}
                  key={activeClip.url}
                  src={activeClip.url}
                  playsInline
                  onTimeUpdate={() => {
                    const v = videoRef.current;
                    if (!v || !activeRange) return;
                    setPlayheadSec(v.currentTime);
                    if (v.currentTime >= activeRange.endSec) {
                      v.pause();
                      setIsPlaying(false);
                    }
                  }}
                  onClick={handleTogglePlay}
                  className="w-full h-full object-contain cursor-pointer"
                />
              )}

              {activeClip && (
                <div className="absolute top-4 left-4 inline-flex items-center gap-1 px-2 py-1 rounded-sm bg-surface-container-lowest/90 border border-outline-variant pointer-events-none">
                  <span
                    className="material-symbols-outlined text-[14px] text-primary"
                    aria-hidden="true"
                  >
                    videocam
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                    {activeClip.metadata.width}×{activeClip.metadata.height}
                  </span>
                </div>
              )}
            </div>

            {/* Transport & Scrubber Bar */}
            {activeRange && (
              <div className="bg-surface-container-low border-t border-outline-variant px-4 py-2 flex items-center gap-4">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                  title={isPlaying ? 'Pause' : 'Play selected part'}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-sm bg-surface-container-high text-on-surface border border-outline-variant hover:bg-surface-container-highest transition-colors duration-state-change ease-state-change shrink-0"
                >
                  <span
                    className="material-symbols-outlined text-[18px]"
                    aria-hidden="true"
                  >
                    {isPlaying ? 'pause' : 'play_arrow'}
                  </span>
                </button>

                {/* Timeline Scrubber with Exact Hover Timestamp Tooltip */}
                <div className="flex-1 flex items-center gap-3 min-w-0">
                  <div
                    className="relative flex-1 h-5 flex items-center cursor-pointer group"
                    onMouseMove={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.max(
                        0,
                        Math.min(
                          1,
                          (e.clientX - rect.left) / Math.max(1, rect.width)
                        )
                      );
                      const t =
                        activeRange.startSec +
                        ratio *
                          Math.max(0, activeRange.endSec - activeRange.startSec);
                      setScrubberHover({ percent: ratio * 100, timeSec: t });
                    }}
                    onMouseLeave={() => setScrubberHover(null)}
                  >
                    {scrubberHover && (
                      <div
                        className="absolute -top-8 -translate-x-1/2 px-2 py-0.5 rounded-sm bg-surface-container-lowest border border-outline font-mono text-mono-sm text-primary tabular-nums shadow-lg pointer-events-none z-20"
                        style={{
                          left: `${Math.max(4, Math.min(96, scrubberHover.percent))}%`,
                        }}
                      >
                        {formatTime(scrubberHover.timeSec)}
                      </div>
                    )}

                    {/* Custom Amber Track */}
                    <div className="relative w-full h-2 rounded-full bg-surface-container-highest overflow-hidden pointer-events-none">
                      <div
                        className="h-full bg-primary-container rounded-full"
                        style={{ width: `${playheadPercent}%` }}
                      />
                      {scrubberHover && (
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-on-surface/80"
                          style={{ left: `${scrubberHover.percent}%` }}
                        />
                      )}
                    </div>

                    {/* Accessible Native Range Overlay */}
                    <input
                      type="range"
                      aria-label="Scrub video timeline"
                      min={activeRange.startSec}
                      max={activeRange.endSec}
                      step={0.05}
                      value={Math.max(
                        activeRange.startSec,
                        Math.min(activeRange.endSec, playheadSec)
                      )}
                      onChange={(e) => handleScrub(parseFloat(e.target.value))}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                  </div>

                  <span className="font-mono text-mono-md text-on-surface-variant tabular-nums shrink-0">
                    {formatTime(playheadSec)} / {formatTime(activeRange.endSec)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!canSplit}
                  onClick={handleSplitAtPlayhead}
                  title="Scrub to any timestamp and click Split to cut out unwanted sections"
                  className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-sm font-label border transition-colors duration-state-change ease-state-change shrink-0 ${
                    canSplit
                      ? 'bg-surface-container-high text-on-surface border-primary hover:bg-surface-container-highest'
                      : 'bg-surface-container-high text-on-surface border-outline-variant opacity-60 cursor-not-allowed'
                  }`}
                >
                  <span
                    className="material-symbols-outlined text-[16px] text-primary"
                    aria-hidden="true"
                  >
                    content_cut
                  </span>
                  <span className="text-label-md">Split Here</span>
                </button>
              </div>
            )}
          </section>

          {/* Video Parts Strip */}
          <section
            aria-label="Video parts"
            className="bg-surface-container-low border border-outline-variant rounded-md p-4 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="font-label text-label-sm uppercase text-on-surface-variant">
                  Video Parts ({keptRanges.length} Kept •{' '}
                  {ranges.length - keptRanges.length} Removed)
                </span>
              </div>

              <div>
                <input
                  ref={addInputRef}
                  type="file"
                  multiple
                  accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      onAddMoreFiles(Array.from(e.target.files));
                      e.target.value = '';
                    }
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => addInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-4 py-1.5 rounded-sm bg-surface-container-high text-on-surface border border-outline-variant hover:border-outline transition-colors duration-state-change"
                >
                  <span
                    className="material-symbols-outlined text-[16px] text-primary"
                    aria-hidden="true"
                  >
                    add
                  </span>
                  <span className="font-label text-label-md">
                    Add Video to Merge
                  </span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto">
              {ranges.map((r, idx) => {
                const isSelected = activeRange && r.id === activeRange.id;
                const dur = Math.max(0, r.endSec - r.startSec);
                return (
                  <div
                    key={r.id}
                    onClick={() => handleSelectRange(r)}
                    className={`flex items-center justify-between gap-4 p-4 rounded-sm border cursor-pointer transition-colors duration-state-change ${
                      r.excluded
                        ? 'bg-surface-container-lowest/60 border-outline-variant opacity-55'
                        : isSelected
                          ? 'bg-surface-container border-primary'
                          : 'bg-surface-container border-outline-variant hover:border-outline'
                    }`}
                  >
                    <div className="flex flex-col gap-1 min-w-0">
                      <span
                        className={`font-mono text-mono-md tabular-nums truncate ${
                          r.excluded
                            ? 'line-through text-on-surface-variant'
                            : isSelected
                              ? 'text-primary'
                              : 'text-on-surface'
                        }`}
                      >
                        Part {idx + 1}: {formatTime(r.startSec)}–
                        {formatTime(r.endSec)}
                      </span>
                      <span className="font-label text-label-md text-on-surface-variant truncate">
                        {r.fileName} ({formatTime(dur)})
                      </span>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleMoveRange(idx, -1)}
                        disabled={idx === 0}
                        aria-label="Move part up"
                        title="Move earlier"
                        className="p-1 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-25 transition-colors"
                      >
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          arrow_upward
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveRange(idx, 1)}
                        disabled={idx === ranges.length - 1}
                        aria-label="Move part down"
                        title="Move later"
                        className="p-1 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-25 transition-colors"
                      >
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          arrow_downward
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleExclude(r.id)}
                        aria-label={r.excluded ? 'Restore part' : 'Remove part'}
                        title={r.excluded ? 'Restore part' : 'Remove unwanted part'}
                        className={`p-1 rounded-sm hover:bg-surface-container-high transition-colors ${
                          r.excluded
                            ? 'text-secondary hover:text-secondary'
                            : 'text-on-surface-variant hover:text-error'
                        }`}
                      >
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          {r.excluded ? 'undo' : 'delete'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Chapters Timeline (Optional) */}
          <section
            aria-label="Chapters timeline"
            className="bg-surface-container-low border border-outline-variant rounded-md p-4 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-2">
                <span
                  className="material-symbols-outlined text-[18px] text-primary"
                  aria-hidden="true"
                >
                  menu_book
                </span>
                <span className="font-label text-label-sm uppercase text-on-surface">
                  Chapters Timeline (Optional)
                </span>
              </div>
              <button
                type="button"
                aria-pressed={autoChaptersEnabled}
                onClick={() =>
                  onChangeAutoChaptersEnabled(!autoChaptersEnabled)
                }
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-sm border transition-colors duration-state-change ${
                  autoChaptersEnabled
                    ? 'bg-surface-container border-primary text-primary'
                    : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <span
                  className="material-symbols-outlined text-[14px]"
                  aria-hidden="true"
                >
                  auto_awesome
                </span>
                <span className="font-label text-label-md font-semibold">
                  Auto-Create Chapters if Empty:{' '}
                  {autoChaptersEnabled ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            <form onSubmit={handleAddChapter} className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-[96px_auto_1fr_auto] gap-2 items-center">
                <input
                  type="text"
                  value={chapterTimeText}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setChapterTimeText(raw);
                    const parsed = parseTimestampInput(raw);
                    if (parsed !== null) {
                      setChapterTimeSec(
                        Math.max(0, Math.min(totalKeptSec, parsed))
                      );
                    }
                  }}
                  onBlur={() => {
                    const parsed = parseTimestampInput(chapterTimeText);
                    if (parsed !== null) {
                      syncChapterTime(parsed, true);
                    } else {
                      setChapterTimeText(formatTime(chapterTimeSec));
                    }
                  }}
                  placeholder="0:00"
                  aria-label="Chapter timestamp"
                  title="Type timestamp as MM:SS (e.g. 1:30) or drag the slider below"
                  className="px-4 py-2 rounded-sm bg-surface-container-lowest border border-outline-variant font-mono text-mono-md text-primary tabular-nums text-center outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => syncChapterTime(currentCombinedSec, false)}
                  title="Copy current video playhead timestamp"
                  className="px-4 py-2 rounded-sm bg-surface-container border border-outline-variant text-label-md font-label text-on-surface hover:bg-surface-container-high transition-colors duration-state-change"
                >
                  Use {formatTime(currentCombinedSec)}
                </button>
                <input
                  type="text"
                  value={chapterTitleInput}
                  onChange={(e) => setChapterTitleInput(e.target.value)}
                  placeholder='Chapter title (e.g. "Build Production-Grade Apps with AI")'
                  aria-label="Chapter title"
                  className="w-full px-4 py-2 rounded-sm bg-surface-container-lowest border border-outline-variant text-body-md text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary"
                />
                <button
                  type="submit"
                  disabled={!chapterTitleInput.trim()}
                  className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded-sm bg-surface-container-high border border-outline-variant text-label-md font-label text-on-surface hover:border-primary disabled:opacity-40 transition-colors duration-state-change"
                >
                  <span
                    className="material-symbols-outlined text-[16px]"
                    aria-hidden="true"
                  >
                    add
                  </span>
                  <span>Add at {formatTime(chapterTimeSec)}</span>
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-4">
                  <span className="font-label text-label-md text-on-surface-variant shrink-0">
                    Pick Chapter Time:
                  </span>
                  <div className="relative flex-1 h-5 flex items-center">
                    <div className="relative w-full h-2 rounded-full bg-surface-container-highest pointer-events-none">
                      <div
                        className="h-full bg-primary-container rounded-full"
                        style={{
                          width: `${
                            totalKeptSec > 0
                              ? Math.min(100, (chapterTimeSec / totalKeptSec) * 100)
                              : 0
                          }%`,
                        }}
                      />
                      <div
                        className="w-3 h-3 rounded-full bg-primary-container border border-on-primary-container absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                        style={{
                          left: `${
                            totalKeptSec > 0
                              ? Math.min(100, (chapterTimeSec / totalKeptSec) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label="Pick chapter timestamp"
                      min={0}
                      max={Math.max(0.1, totalKeptSec)}
                      step={0.5}
                      value={Math.min(totalKeptSec, chapterTimeSec)}
                      onChange={(e) =>
                        syncChapterTime(parseFloat(e.target.value), true)
                      }
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">
                    {formatTime(chapterTimeSec)} / {formatTime(totalKeptSec)}
                  </span>
                </div>

                {customChapters.length > 0 ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {customChapters.map((ch, idx) => (
                      <div
                        key={ch.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-sm bg-surface-container-lowest border border-primary/40 text-label-md text-on-surface"
                      >
                        <button
                          type="button"
                          onClick={() => syncChapterTime(ch.timeSec, true)}
                          className="font-mono text-mono-sm text-primary hover:underline tabular-nums"
                          title="Jump video preview to this chapter"
                        >
                          Part {idx + 1} ({formatTime(ch.timeSec)})
                        </button>
                        <span className="font-label font-medium">{ch.title}</span>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeCustomChapters(
                              customChapters.filter((c) => c.id !== ch.id)
                            )
                          }
                          aria-label={`Remove chapter ${ch.title}`}
                          className="text-on-surface-variant hover:text-error transition-colors"
                          title="Remove chapter"
                        >
                          <span
                            className="material-symbols-outlined text-[14px]"
                            aria-hidden="true"
                          >
                            delete
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="font-label text-label-md text-on-surface-variant">
                    Type a timestamp (e.g. 1:30) or drag the amber slider to
                    place custom chapters, or leave empty to auto-create
                    chapters.
                  </p>
                )}
              </div>
            </form>
          </section>
        </div>

        {/* Right Column: Organized Tabbed Studio Inspector */}
        <aside
          aria-label="Studio style inspector"
          className="bg-surface-container-low border border-outline-variant rounded-md flex flex-col overflow-hidden"
        >
          <div className="flex flex-col">
            {/* 3-Tab Header */}
            <div
              role="tablist"
              aria-label="Studio inspector sections"
              className="grid grid-cols-3 p-2 gap-1 bg-surface-container-lowest border-b border-outline-variant"
            >
              {(
                [
                  { id: 'audio', label: 'Audio', icon: 'graphic_eq' },
                  { id: 'brand', label: 'Brand Kit', icon: 'palette' },
                  { id: 'captions', label: 'Captions', icon: 'subtitles' },
                ] as const
              ).map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    id={`tab-${tab.id}`}
                    type="button"
                    aria-selected={isSelected}
                    aria-controls={`panel-${tab.id}`}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center justify-center gap-1.5 px-2 py-2 rounded-sm font-label transition-colors duration-state-change ease-state-change ${
                      isSelected
                        ? 'bg-surface-container-high text-primary font-semibold'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    <span
                      className="material-symbols-outlined text-[16px]"
                      aria-hidden="true"
                    >
                      {tab.icon}
                    </span>
                    <span className="text-label-md">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Panel 1: Audio & Voice */}
            {activeTab === 'audio' && (
              <div
                role="tabpanel"
                id="panel-audio"
                aria-labelledby="tab-audio"
                className="p-6 flex flex-col gap-6"
              >
                {/* Background Music */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="material-symbols-outlined text-[16px] text-primary"
                      aria-hidden="true"
                    >
                      music_note
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-surface">
                      Background Music (Auto-Ducked)
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {AUDIO_LIBRARY_TRACKS.map((track) => {
                      const active = musicMood === track.id;
                      return (
                        <button
                          key={track.id}
                          type="button"
                          aria-pressed={active}
                          title={track.vibeHint}
                          onClick={() => onChangeMusicMood(track.id)}
                          className={`px-3.5 py-1.5 rounded-sm border text-label-md font-label transition-colors duration-state-change ${
                            active
                              ? 'bg-surface-container-high border-primary text-primary font-semibold'
                              : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {track.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Voice Enhancement */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="material-symbols-outlined text-[16px] text-secondary"
                      aria-hidden="true"
                    >
                      mic
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-surface">
                      Voice Enhancement
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {VOICE_PROFILES.map((vp) => {
                      const active = voiceProfile === vp.id;
                      return (
                        <button
                          key={vp.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangeVoiceProfile(vp.id)}
                          className={`text-left p-4 rounded-sm bg-surface-container border flex flex-col gap-1 transition-colors duration-state-change ${
                            active
                              ? 'border-secondary'
                              : 'border-outline-variant hover:border-outline'
                          }`}
                        >
                          <span
                            className={`font-label text-label-lg text-on-surface ${
                              active ? 'font-semibold' : ''
                            }`}
                          >
                            {vp.label}
                          </span>
                          <span className="font-label text-label-md text-on-surface-variant">
                            {vp.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Separated Audio */}
                <div className="flex flex-col gap-2.5 pt-4 border-t border-outline-variant">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-label text-label-sm uppercase text-on-surface-variant">
                      Separated Audio
                    </span>
                    <span className="font-label text-label-md text-on-surface-variant">
                      Adobe Podcast ready
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isExtractingWav || keptRanges.length === 0}
                      onClick={handleDownloadSeparatedWav}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-sm bg-surface-container border border-outline-variant text-label-md font-label text-on-surface hover:bg-surface-container-high disabled:opacity-40 transition-colors duration-state-change"
                    >
                      {isExtractingWav ? (
                        <Loader2 className="w-4 h-4 animate-spin text-primary" />
                      ) : (
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          download
                        </span>
                      )}
                      <span>
                        {isExtractingWav ? 'Extracting...' : 'Download .wav'}
                      </span>
                    </button>

                    <input
                      ref={customAudioInputRef}
                      type="file"
                      accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        if (f) onChangeCustomAudioFile(f);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => customAudioInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-sm bg-surface-container border border-outline-variant text-label-md font-label text-secondary hover:bg-surface-container-high transition-colors duration-state-change"
                    >
                      <span
                        className="material-symbols-outlined text-[16px]"
                        aria-hidden="true"
                      >
                        upload
                      </span>
                      <span>Re-Upload Audio</span>
                    </button>
                  </div>

                  {customAudioFile && (
                    <div className="px-3 py-2 rounded-sm bg-surface-container-lowest border border-secondary/50 flex items-center justify-between gap-2 text-label-md">
                      <span className="text-secondary truncate">
                        Clean audio:{' '}
                        <strong className="font-semibold text-on-surface">
                          {customAudioFile.name}
                        </strong>{' '}
                        (RNNoise bypassed)
                      </span>
                      <button
                        type="button"
                        onClick={() => onChangeCustomAudioFile(null)}
                        aria-label="Revert to original video audio"
                        title="Revert to original video audio"
                        className="text-on-surface-variant hover:text-error shrink-0"
                      >
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          delete
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Screen Studio Mode */}
                <div className="p-4 rounded-sm bg-surface-container border border-outline-variant flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                      <span
                        className="material-symbols-outlined text-[18px] text-tertiary"
                        aria-hidden="true"
                      >
                        desktop_windows
                      </span>
                      <span className="font-label text-label-md text-on-surface">
                        Screen Studio Mode
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-pressed={screenStudio.enabled}
                      onClick={() =>
                        onChangeScreenStudio({
                          ...screenStudio,
                          enabled: !screenStudio.enabled,
                        })
                      }
                      className={`px-2.5 py-1 rounded-sm border font-mono text-mono-sm transition-colors duration-state-change ${
                        screenStudio.enabled
                          ? 'bg-surface-container-high border-tertiary text-tertiary font-semibold'
                          : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant'
                      }`}
                    >
                      {screenStudio.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {screenStudio.enabled && (
                    <div className="flex flex-col gap-2 pt-2 border-t border-outline-variant">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-label text-label-md text-on-surface-variant">
                          macOS Window Bar
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeScreenStudio({
                              ...screenStudio,
                              windowChrome: !screenStudio.windowChrome,
                            })
                          }
                          className={`px-2 py-0.5 rounded-sm border font-mono text-mono-sm transition-colors ${
                            screenStudio.windowChrome
                              ? 'bg-surface-container-high border-primary text-primary'
                              : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant'
                          }`}
                        >
                          {screenStudio.windowChrome ? 'ON' : 'OFF'}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {WALLPAPER_PRESETS.map((wp) => {
                          const active = screenStudio.wallpaper === wp.id;
                          return (
                            <button
                              key={wp.id}
                              type="button"
                              onClick={() =>
                                onChangeScreenStudio({
                                  ...screenStudio,
                                  wallpaper: wp.id,
                                })
                              }
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-label-md border transition-colors ${
                                active
                                  ? 'border-primary text-primary bg-surface-container-high'
                                  : 'border-outline-variant text-on-surface-variant bg-surface-container-lowest hover:text-on-surface'
                              }`}
                            >
                              <span
                                className="w-3 h-3 rounded-full border border-on-surface/20 shrink-0"
                                style={{ background: wp.previewCss }}
                              />
                              {wp.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Panel 2: Brand Kit */}
            {activeTab === 'brand' && (
              <div
                role="tabpanel"
                id="panel-brand"
                aria-labelledby="tab-brand"
                className="p-6 flex flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm uppercase text-on-surface">
                    Saved Brand Kit
                  </span>
                  <span className="font-label text-label-md text-secondary">
                    Auto-Saved
                  </span>
                </div>

                {/* Live Looping Intro & Outro Preview Stage */}
                <BrandIntroPreview branding={channelBranding} />

                {/* Logo Upload + Brand Color Swatches */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const dataUrl = await resizeLogoFileToDataUrl(f);
                          onChangeChannelBranding({
                            ...channelBranding,
                            logoDataUrl: dataUrl,
                          });
                        } catch {
                          // ignore invalid image
                        }
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    {channelBranding.logoDataUrl ? (
                      <div className="flex items-center gap-2 px-2 py-1 rounded-sm bg-surface-container-lowest border border-outline-variant">
                        <img
                          src={channelBranding.logoDataUrl}
                          alt="Brand logo"
                          className="w-5 h-5 object-contain rounded-sm"
                        />
                        <button
                          type="button"
                          onClick={() => logoInputRef.current?.click()}
                          className="font-label text-label-md text-primary hover:underline"
                        >
                          Change
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeChannelBranding({
                              ...channelBranding,
                              logoDataUrl: '',
                            })
                          }
                          aria-label="Remove logo"
                          className="text-on-surface-variant hover:text-error"
                        >
                          <span
                            className="material-symbols-outlined text-[14px]"
                            aria-hidden="true"
                          >
                            delete
                          </span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-surface-container border border-outline-variant text-label-md font-label text-on-surface hover:bg-surface-container-high transition-colors"
                      >
                        <span
                          className="material-symbols-outlined text-[15px] text-primary"
                          aria-hidden="true"
                        >
                          add_photo_alternate
                        </span>
                        Upload Logo PNG
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {BRAND_COLOR_PALETTES.map((pal) => {
                      const active =
                        channelBranding.primaryColor === pal.primary;
                      return (
                        <button
                          key={pal.id}
                          type="button"
                          title={pal.label}
                          onClick={() =>
                            onChangeChannelBranding({
                              ...channelBranding,
                              primaryColor: pal.primary,
                              accentColor: pal.accent,
                            })
                          }
                          className={`w-5 h-5 rounded-full border-2 transition-transform ${
                            active
                              ? 'border-on-surface scale-110'
                              : 'border-outline-variant hover:scale-105'
                          }`}
                          style={{
                            background: `linear-gradient(135deg, ${pal.primary}, ${pal.accent})`,
                          }}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Brand Name + Tagline */}
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={channelBranding.channelName}
                    onChange={(e) =>
                      onChangeChannelBranding({
                        ...channelBranding,
                        channelName: e.target.value,
                      })
                    }
                    placeholder="Channel Name"
                    aria-label="Brand name"
                    className="px-3 py-2 rounded-sm bg-surface-container-lowest border border-outline-variant text-body-md text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary"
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
                    placeholder="Tagline (optional)"
                    aria-label="Brand subtitle"
                    className="px-3 py-2 rounded-sm bg-surface-container-lowest border border-outline-variant text-body-md text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary"
                  />
                </div>

                {/* Intro Styles */}
                <div className="flex flex-wrap gap-1.5">
                  {INTRO_ANIMATION_STYLES.map((style) => {
                    const active = channelBranding.introStyle === style.id;
                    return (
                      <button
                        key={style.id}
                        type="button"
                        onClick={() =>
                          onChangeChannelBranding({
                            ...channelBranding,
                            introStyle: style.id,
                          })
                        }
                        className={`px-2.5 py-1.5 rounded-sm border text-label-md font-label transition-colors duration-state-change ${
                          active
                            ? 'bg-surface-container-high border-primary text-primary font-semibold'
                            : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {style.label}
                      </button>
                    );
                  })}
                </div>

                {/* Outro & Watermark Controls */}
                <div className="flex flex-col gap-2 pt-3 border-t border-outline-variant">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeChannelBranding({
                          ...channelBranding,
                          outroEnabled: !channelBranding.outroEnabled,
                        })
                      }
                      className={`px-2.5 py-1 rounded-sm border text-label-md font-label transition-colors ${
                        channelBranding.outroEnabled
                          ? 'bg-surface-container-high border-primary text-primary font-semibold'
                          : 'bg-surface-container border-outline-variant text-on-surface-variant'
                      }`}
                    >
                      Outro Card: {channelBranding.outroEnabled ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeChannelBranding({
                          ...channelBranding,
                          showWatermark: !channelBranding.showWatermark,
                        })
                      }
                      className={`px-2.5 py-1 rounded-sm border text-label-md font-label transition-colors ${
                        channelBranding.showWatermark
                          ? 'bg-surface-container-high border-secondary text-secondary font-semibold'
                          : 'bg-surface-container border-outline-variant text-on-surface-variant'
                      }`}
                    >
                      Watermark: {channelBranding.showWatermark ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {channelBranding.outroEnabled && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={channelBranding.outroCta ?? ''}
                        onChange={(e) =>
                          onChangeChannelBranding({
                            ...channelBranding,
                            outroCta: e.target.value,
                          })
                        }
                        placeholder="LIKE, SHARE & SUBSCRIBE"
                        aria-label="Outro CTA"
                        className="px-3 py-2 rounded-sm bg-surface-container-lowest border border-outline-variant text-label-md text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary"
                      />
                      <input
                        type="text"
                        value={channelBranding.outroHandle ?? ''}
                        onChange={(e) =>
                          onChangeChannelBranding({
                            ...channelBranding,
                            outroHandle: e.target.value,
                          })
                        }
                        placeholder="@handle or website"
                        aria-label="Handle or website"
                        className="px-3 py-2 rounded-sm bg-surface-container-lowest border border-outline-variant text-label-md text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Panel 3: Captions & Format */}
            {activeTab === 'captions' && (
              <div
                role="tabpanel"
                id="panel-captions"
                aria-labelledby="tab-captions"
                className="p-6 flex flex-col gap-6"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <button
                    type="button"
                    aria-pressed={captionsEnabled}
                    onClick={() => onChangeCaptionsEnabled(!captionsEnabled)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-sm border text-label-md font-label font-semibold transition-colors duration-state-change ${
                      captionsEnabled
                        ? 'bg-surface-container border-secondary text-secondary'
                        : 'bg-surface-container border-outline-variant text-on-surface-variant'
                    }`}
                  >
                    <span
                      className="material-symbols-outlined text-[16px]"
                      aria-hidden="true"
                    >
                      subtitles
                    </span>
                    <span>Captions: {captionsEnabled ? 'ON' : 'OFF'}</span>
                  </button>

                  <select
                    aria-label="Color grade preset"
                    value={colorGrade}
                    onChange={(e) =>
                      onChangeColorGrade(e.target.value as ColorGradePreset)
                    }
                    className="px-3 py-1.5 rounded-sm bg-surface-container-lowest border border-outline-variant font-label text-label-md text-on-surface outline-none focus:border-primary"
                  >
                    {COLOR_GRADE_PRESETS.map((c) => (
                      <option key={c.id} value={c.id}>
                        Color: {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {captionsEnabled && (
                  <div className="flex flex-col gap-2">
                    <span className="font-label text-label-sm uppercase text-on-surface-variant">
                      Caption Language
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {LANGUAGE_MODES.map((lang) => {
                        const active = languageMode === lang.id;
                        return (
                          <button
                            key={lang.id}
                            type="button"
                            onClick={() => onChangeLanguageMode(lang.id)}
                            className={`px-3.5 py-1.5 rounded-sm border text-label-md font-label transition-colors duration-state-change ${
                              active
                                ? 'bg-surface-container-high border-primary text-primary font-semibold'
                                : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                            }`}
                          >
                            {lang.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <span className="font-label text-label-sm uppercase text-on-surface-variant">
                    Edit Pacing
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {VIBES.map((v) => {
                      const active = vibe === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => onChangeVibe(v.id)}
                          className={`px-3.5 py-1.5 rounded-sm border text-label-md font-label transition-colors duration-state-change ${
                            active
                              ? 'bg-surface-container-high border-primary text-primary font-semibold'
                              : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {v.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <span className="font-label text-label-sm uppercase text-on-surface-variant">
                    Aspect Ratio
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {ASPECT_RATIOS.map((ar) => {
                      const active = aspectRatio === ar.id;
                      return (
                        <button
                          key={ar.id}
                          type="button"
                          onClick={() => onChangeAspectRatio(ar.id)}
                          className={`px-3.5 py-1.5 rounded-sm border text-label-md font-label transition-colors duration-state-change ${
                            active
                              ? 'bg-surface-container-high border-primary text-primary font-semibold'
                              : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {ar.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Inspector Footer CTA */}
          <div className="p-4 bg-surface-container-lowest border-t border-outline-variant">
            <button
              type="button"
              disabled={keptRanges.length === 0}
              onClick={onStartAutoEdit}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm bg-primary-container text-on-primary-container font-label hover:bg-primary disabled:opacity-40 transition-colors duration-state-change ease-state-change"
            >
              <span
                className="material-symbols-outlined text-[18px]"
                aria-hidden="true"
              >
                auto_awesome
              </span>
              <span className="text-label-lg font-semibold">
                Start AI Auto-Edit ({formatTime(totalKeptSec)} kept)
              </span>
            </button>
          </div>
        </aside>
      </main>
    </div>
  );
};
