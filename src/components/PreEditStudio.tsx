import React, { useMemo, useRef, useState } from 'react';
import {
  Scissors,
  Trash2,
  RotateCcw,
  Plus,
  Play,
  Pause,
  Music,
  Mic,
  Tv,
  Captions,
  SplitSquareHorizontal,
  Sparkles,
  Palette,
  ArrowUp,
  ArrowDown,
  BookOpen,
  ImagePlus,
  BookmarkCheck,
  Monitor,
  Download,
  Upload,
  FileAudio,
  Loader2,
} from 'lucide-react';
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
      if (v.currentTime < activeRange.startSec || v.currentTime >= activeRange.endSec - 0.05) {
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
      if (clamped <= offset + dur + 0.01 || r === keptRanges[keptRanges.length - 1]) {
        const localTime = Math.min(r.endSec, r.startSec + Math.max(0, clamped - offset));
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
    const clamped = Math.max(0, Math.min(totalKeptSec, Math.round(sec * 10) / 10));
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
          const combined = Math.round((offset + Math.max(0, val - r.startSec)) * 10) / 10;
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
      const neededIndices = Array.from(new Set(keptRanges.map((r) => r.clipIndex)));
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
        const s1 = Math.min(ext.monoPcm.length, Math.floor(r.endSec * ext.sampleRate));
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

  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col gap-5">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-violet-400">
            Step 2 of 2 • Pre-Edit Studio
          </span>
          <h2 className="text-xl sm:text-2xl font-bold text-white">
            Trim Unwanted Parts &amp; Pick Your Style
          </h2>
        </div>

        <button
          type="button"
          disabled={keptRanges.length === 0}
          onClick={onStartAutoEdit}
          className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 disabled:opacity-40 text-white shadow-lg shadow-violet-950/50 transition-all"
        >
          <Sparkles className="w-4 h-4" />
          Start AI Auto-Edit ({formatTime(totalKeptSec)})
        </button>
      </div>

      {/* Interactive Scrubber + Split & Remove Unwanted Parts */}
      <div className="p-5 rounded-2xl bg-zinc-900/75 border border-zinc-800 flex flex-col gap-4">
        <div className="relative w-full bg-black rounded-xl overflow-hidden flex justify-center border border-zinc-800">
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
              className="max-h-[42vh] w-auto object-contain cursor-pointer"
            />
          )}
        </div>

        {/* Scrubber + Split Here Controls */}
        {activeRange && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white"
                title={isPlaying ? 'Pause' : 'Play selected part'}
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 fill-current" />
                )}
              </button>

              <div
                className="relative flex-1 flex items-center py-1"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                  );
                  const t =
                    activeRange.startSec +
                    ratio * Math.max(0, activeRange.endSec - activeRange.startSec);
                  setScrubberHover({ percent: ratio * 100, timeSec: t });
                }}
                onMouseLeave={() => setScrubberHover(null)}
              >
                {scrubberHover && (
                  <div
                    className="absolute -top-8 -translate-x-1/2 px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-700 font-mono text-[11px] font-bold text-violet-300 shadow-lg pointer-events-none z-20"
                    style={{
                      left: `${Math.max(4, Math.min(96, scrubberHover.percent))}%`,
                    }}
                  >
                    {formatTime(scrubberHover.timeSec)}
                  </div>
                )}
                <input
                  type="range"
                  min={activeRange.startSec}
                  max={activeRange.endSec}
                  step={0.05}
                  value={Math.max(
                    activeRange.startSec,
                    Math.min(activeRange.endSec, playheadSec)
                  )}
                  onChange={(e) => handleScrub(parseFloat(e.target.value))}
                  className="w-full accent-violet-500 cursor-pointer"
                />
              </div>

              <span className="font-mono text-xs text-zinc-300 shrink-0">
                {formatTime(playheadSec)} / {formatTime(activeRange.endSec)}
              </span>

              <button
                type="button"
                disabled={!canSplit}
                onClick={handleSplitAtPlayhead}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-all shrink-0 ${
                  canSplit
                    ? 'bg-violet-600 hover:bg-violet-500 border-violet-400 text-white'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
                title="Scrub to any timestamp and click Split to cut out unwanted sections"
              >
                <Scissors className="w-3.5 h-3.5" />
                Split Here
              </button>
            </div>

            {/* Split Parts & Multi-Clip Merge Strip */}
            <div className="pt-2 border-t border-zinc-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Video Parts ({keptRanges.length} kept •{' '}
                  {ranges.length - keptRanges.length} removed)
                </span>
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Video to Merge
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto">
                {ranges.map((r, idx) => {
                  const isSelected = r.id === activeRange.id;
                  const dur = Math.max(0, r.endSec - r.startSec);
                  return (
                    <div
                      key={r.id}
                      onClick={() => handleSelectRange(r)}
                      className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 cursor-pointer transition-all ${
                        r.excluded
                          ? 'bg-zinc-950/40 border-zinc-800/60 text-zinc-500 opacity-60'
                          : isSelected
                            ? 'bg-violet-600/15 border-violet-500 text-zinc-100'
                            : 'bg-zinc-950/80 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <p
                          className={`font-semibold truncate ${
                            r.excluded ? 'line-through' : ''
                          }`}
                        >
                          Part {idx + 1}: {formatTime(r.startSec)}–
                          {formatTime(r.endSec)}
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate">
                          {r.fileName} ({formatTime(dur)})
                        </p>
                      </div>

                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleMoveRange(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded hover:bg-zinc-800 disabled:opacity-25"
                          title="Move earlier"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveRange(idx, 1)}
                          disabled={idx === ranges.length - 1}
                          className="p-1 rounded hover:bg-zinc-800 disabled:opacity-25"
                          title="Move later"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleExclude(r.id)}
                          className={`p-1 rounded transition-colors ${
                            r.excluded
                              ? 'hover:bg-emerald-500/20 text-emerald-400'
                              : 'hover:bg-rose-500/20 text-rose-400'
                          }`}
                          title={r.excluded ? 'Restore part' : 'Remove unwanted part'}
                        >
                          {r.excluded ? (
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Custom Chapters on Timeline (Optional -> Falls back to Auto Chapters) */}
      <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Chapters Timeline (Optional)
            </span>
          </div>
          <button
            type="button"
            onClick={() => onChangeAutoChaptersEnabled(!autoChaptersEnabled)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
              autoChaptersEnabled
                ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400'
            }`}
          >
            <SplitSquareHorizontal className="w-3.5 h-3.5" />
            Auto-Create Chapters if Empty: {autoChaptersEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <form onSubmit={handleAddChapter} className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                type="text"
                aria-label="Chapter timestamp (MM:SS)"
                value={chapterTimeText}
                onChange={(e) => {
                  const raw = e.target.value;
                  setChapterTimeText(raw);
                  const parsed = parseTimestampInput(raw);
                  if (parsed !== null) {
                    setChapterTimeSec(Math.max(0, Math.min(totalKeptSec, parsed)));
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
                title="Type timestamp as MM:SS (e.g. 1:30) or drag the slider below"
                className="w-20 px-3 py-2 rounded-xl bg-zinc-950 border border-amber-500/40 focus:border-amber-400 font-mono text-sm text-amber-200 text-center outline-none"
              />
              <button
                type="button"
                onClick={() => syncChapterTime(currentCombinedSec, false)}
                className="px-2.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-300 shrink-0 transition-colors"
                title="Copy current video playhead timestamp"
              >
                Use {formatTime(currentCombinedSec)}
              </button>
            </div>

            <input
              type="text"
              value={chapterTitleInput}
              onChange={(e) => setChapterTitleInput(e.target.value)}
              placeholder='Chapter title (e.g. "Build Production-Grade Apps with AI")'
              className="flex-1 px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-amber-400 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none"
            />

            <button
              type="submit"
              disabled={!chapterTitleInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 disabled:opacity-40 transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add at {formatTime(chapterTimeSec)}
            </button>
          </div>

          {/* Dedicated Chapter Timestamp Slider */}
          <div className="flex items-center gap-3 px-1">
            <span className="text-[11px] text-zinc-400 shrink-0">
              Pick Chapter Time:
            </span>
            <input
              type="range"
              aria-label="Pick chapter timestamp"
              min={0}
              max={Math.max(0.1, totalKeptSec)}
              step={0.5}
              value={Math.min(totalKeptSec, chapterTimeSec)}
              onChange={(e) => syncChapterTime(parseFloat(e.target.value), true)}
              className="flex-1 accent-amber-400 cursor-pointer"
            />
            <span className="font-mono text-xs text-amber-300 shrink-0">
              {formatTime(chapterTimeSec)} / {formatTime(totalKeptSec)}
            </span>
          </div>
        </form>

        {customChapters.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {customChapters.map((ch, idx) => (
              <div
                key={ch.id}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-950 border border-amber-500/30 text-xs text-zinc-200"
              >
                <button
                  type="button"
                  onClick={() => syncChapterTime(ch.timeSec, true)}
                  className="font-mono text-amber-300 hover:underline"
                  title="Jump video preview to this chapter"
                >
                  Part {idx + 1} ({formatTime(ch.timeSec)})
                </button>
                <span className="font-medium">{ch.title}</span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeCustomChapters(
                      customChapters.filter((c) => c.id !== ch.id)
                    )
                  }
                  className="text-zinc-500 hover:text-rose-400"
                  title="Remove chapter"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-zinc-500">
            Type a timestamp (e.g. <code>1:30</code>) or drag the amber slider
            to place custom chapters, or leave empty to auto-create chapters.
          </p>
        )}
      </div>

      {/* Audio, Voice, Intro & Captions Studio Settings Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Background Music & Studio Voice Profile */}
        <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
          <div>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
              <Music className="w-3.5 h-3.5 text-fuchsia-400" />
              Background Music (Auto-Ducked Under Voice)
            </label>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {AUDIO_LIBRARY_TRACKS.map((track) => {
                const active = musicMood === track.id;
                return (
                  <button
                    key={track.id}
                    type="button"
                    title={track.vibeHint}
                    onClick={() => onChangeMusicMood(track.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {track.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
              <Mic className="w-3.5 h-3.5 text-emerald-400" />
              Voice Enhancement (Movie / Podcast Quality)
            </label>
            <div className="mt-2 grid grid-cols-1 gap-1.5">
              {VOICE_PROFILES.map((vp) => {
                const active = voiceProfile === vp.id;
                return (
                  <button
                    key={vp.id}
                    type="button"
                    onClick={() => onChangeVoiceProfile(vp.id)}
                    className={`px-3 py-2 rounded-xl text-left border transition-all ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400/70 text-emerald-100'
                        : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <p className="text-xs font-semibold">{vp.label}</p>
                    <p className="text-[11px] text-zinc-500">{vp.hint}</p>
                  </button>
                );
              })}
            </div>
          </div>
          {/* External Audio Separation: Download .WAV -> Clean Externally -> Re-Upload */}
          <div className="pt-3 border-t border-zinc-800/80 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                <FileAudio className="w-3.5 h-3.5 text-emerald-400" />
                Separated Audio (External Clean)
              </label>
              <span className="text-[10px] text-zinc-500">
                Adobe Podcast / Audacity ready
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isExtractingWav || keptRanges.length === 0}
                onClick={handleDownloadSeparatedWav}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 disabled:opacity-40 transition-colors"
              >
                {isExtractingWav ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                )}
                {isExtractingWav ? 'Extracting WAV...' : 'Download Audio (.wav)'}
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-200 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Re-Upload Cleaned Audio
              </button>
            </div>

            {customAudioFile && (
              <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
                <span className="text-emerald-200 truncate">
                  Using clean audio:{' '}
                  <strong className="font-semibold">
                    {customAudioFile.name}
                  </strong>{' '}
                  (RNNoise bypassed)
                </span>
                <button
                  type="button"
                  onClick={() => onChangeCustomAudioFile(null)}
                  className="text-emerald-300 hover:text-rose-400 shrink-0"
                  title="Revert to original video audio"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Screen Studio Mode (Ideal for Screen Recordings) */}
          <div className="pt-3 border-t border-zinc-800/80 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                <Monitor className="w-3.5 h-3.5 text-sky-400" />
                Screen Studio Mode
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onChangeScreenStudio({
                      ...screenStudio,
                      enabled: !screenStudio.enabled,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                    screenStudio.enabled
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  {screenStudio.enabled ? 'ON' : 'OFF'}
                </button>
                {screenStudio.enabled && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeScreenStudio({
                        ...screenStudio,
                        windowChrome: !screenStudio.windowChrome,
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      screenStudio.windowChrome
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                    }`}
                  >
                    macOS Bar: {screenStudio.windowChrome ? 'ON' : 'OFF'}
                  </button>
                )}
              </div>
            </div>

            {screenStudio.enabled && (
              <div className="flex flex-wrap items-center gap-2">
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
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-all ${
                        active
                          ? 'border-white text-white bg-zinc-800'
                          : 'border-zinc-800 text-zinc-400 bg-zinc-950 hover:text-zinc-200'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                        style={{ background: wp.previewCss }}
                      />
                      {wp.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Saved Brand Kit (Logo, Colors, Intro, Outro), Captions & Visual Style */}
        <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
          {/* Saved Brand Kit */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                <Tv className="w-3.5 h-3.5 text-violet-400" />
                Saved Brand Kit (Intro + Outro)
              </label>
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                <BookmarkCheck className="w-3 h-3" />
                Auto-Saved
              </span>
            </div>

            {/* Live Looping Intro & Outro Animation Preview */}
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
                  <div className="flex items-center gap-2 px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800">
                    <img
                      src={channelBranding.logoDataUrl}
                      alt="Brand logo"
                      className="w-6 h-6 object-contain rounded"
                    />
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="text-[11px] text-violet-300 hover:text-violet-200"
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
                      className="text-zinc-500 hover:text-rose-400"
                      title="Remove logo"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition-colors"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-fuchsia-400" />
                    Upload Logo PNG
                  </button>
                )}
              </div>

              {/* Color Palette Swatches */}
              <div className="flex items-center gap-1.5">
                {BRAND_COLOR_PALETTES.map((pal) => {
                  const active = channelBranding.primaryColor === pal.primary;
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
                      className={`w-6 h-6 rounded-full border-2 transition-transform ${
                        active
                          ? 'border-white scale-110'
                          : 'border-zinc-700 hover:scale-105'
                      }`}
                      style={{
                        background: `linear-gradient(135deg, ${pal.primary}, ${pal.accent})`,
                      }}
                    />
                  );
                })}
              </div>
            </div>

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
                placeholder="Channel Name (e.g. MOSH)"
                className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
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
                className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {INTRO_ANIMATION_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() =>
                    onChangeChannelBranding({
                      ...channelBranding,
                      introStyle: style.id,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                    channelBranding.introStyle === style.id
                      ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {style.label}
                </button>
              ))}
            </div>

            {/* Animated Outro Card + Corner Watermark Toggles */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  onChangeChannelBranding({
                    ...channelBranding,
                    outroEnabled: !channelBranding.outroEnabled,
                  })
                }
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  channelBranding.outroEnabled
                    ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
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
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  channelBranding.showWatermark
                    ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                }`}
              >
                Corner Watermark: {channelBranding.showWatermark ? 'ON' : 'OFF'}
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
                  placeholder="Outro CTA (LIKE & SUBSCRIBE)"
                  className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-fuchsia-500 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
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
                  className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-fuchsia-500 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
                />
              </div>
            )}
          </div>

          {/* Captions ON/OFF + Language */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => onChangeCaptionsEnabled(!captionsEnabled)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                  captionsEnabled
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                }`}
              >
                <Captions className="w-3.5 h-3.5" />
                Captions: {captionsEnabled ? 'ON' : 'OFF'}
              </button>

              <div className="flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-amber-400" />
                <select
                  aria-label="Color preset"
                  value={colorGrade}
                  onChange={(e) =>
                    onChangeColorGrade(e.target.value as ColorGradePreset)
                  }
                  className="px-2.5 py-1 rounded-lg text-xs bg-zinc-950 border border-zinc-800 text-zinc-200 outline-none"
                >
                  {COLOR_GRADE_PRESETS.map((c) => (
                    <option key={c.id} value={c.id}>
                      Color: {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {captionsEnabled && (
              <div className="flex flex-wrap gap-1.5">
                {LANGUAGE_MODES.map((lang) => (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => onChangeLanguageMode(lang.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                      languageMode === lang.id
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Vibe & Aspect Ratio */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
            <div className="flex flex-wrap gap-1">
              {VIBES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onChangeVibe(v.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium border ${
                    vibe === v.id
                      ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {ASPECT_RATIOS.map((ar) => (
                <button
                  key={ar.id}
                  type="button"
                  onClick={() => onChangeAspectRatio(ar.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium border ${
                    aspectRatio === ar.id
                      ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  {ar.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Sticky-Style Primary CTA */}
      <div className="flex justify-end">
        <button
          type="button"
          disabled={keptRanges.length === 0}
          onClick={onStartAutoEdit}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 disabled:opacity-40 text-white shadow-lg shadow-violet-950/50 transition-all"
        >
          <Sparkles className="w-4 h-4" />
          Start AI Auto-Edit ({formatTime(totalKeptSec)} kept)
        </button>
      </div>
    </div>
  );
};
