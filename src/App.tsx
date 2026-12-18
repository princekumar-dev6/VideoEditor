import { useMemo, useRef, useState } from 'react';
import {
  Download,
  Scissors,
  Volume2,
  Clock,
  ArrowLeft,
  X,
  Sparkles,
  Check,
  Captions,
  FileText,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Music,
  Palette,
  Layers,
  SplitSquareHorizontal,
  Tv,
} from 'lucide-react';
import type {
  AspectRatioOption,
  CaptionStyle,
  ChannelBranding,
  ColorGradePreset,
  DirectorSettings,
  EditVibe,
  ExportProgress,
  IntroAnimationStyle,
  MusicMood,
  PipelineProgress,
  SpeechLanguageMode,
} from './types/edl';
import { detectBrowserCapabilities } from './engine/videoValidator';
import {
  instantEditTranscriptWord,
  instantUpdateCaptionStyle,
  instantUpdateDirectorSettings,
  processRawVideos,
  regenerateProjectWithFeedback,
  type ProcessedProject,
} from './engine/pipelineRunner';
import { AUDIO_LIBRARY_TRACKS } from './engine/audioLibrary';
import { COLOR_GRADE_PRESETS } from './engine/visualEffects';
import { INTRO_ANIMATION_STYLES } from './engine/introAndChapterRenderer';
import { exportEditedMp4 } from './engine/mp4Exporter';
import { formatTime } from './engine/edlUtils';
import { DropzoneView } from './components/DropzoneView';
import { ProcessingView } from './components/ProcessingView';
import { PreviewPlayer } from './components/PreviewPlayer';
import { FeedbackPanel } from './components/FeedbackPanel';

const CAPTION_PRESETS: Array<{ id: CaptionStyle; label: string }> = [
  { id: 'bold-pop', label: 'Bold Pop' },
  { id: 'karaoke-pill', label: 'Karaoke Pill' },
  { id: 'clean-minimal', label: 'Clean Minimal' },
  { id: 'neon-glow', label: 'Neon Glow' },
  { id: 'none', label: 'Off' },
];

export function App() {
  const capabilities = useMemo(() => detectBrowserCapabilities(), []);

  const [vibe, setVibe] = useState<EditVibe>('auto');
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>('original');
  const [languageMode, setLanguageMode] = useState<SpeechLanguageMode>('hi-to-en');
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(true);
  const [autoChaptersEnabled, setAutoChaptersEnabled] = useState<boolean>(true);
  const [channelBranding, setChannelBranding] = useState<ChannelBranding>({
    channelName: '',
    tagline: '',
    introStyle: 'mosh-prism',
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [processingFileName, setProcessingFileName] = useState<string>('');
  const [progress, setProgress] = useState<PipelineProgress>({
    stage: 'idle',
    percent: 0,
    message: '',
  });

  const [versions, setVersions] = useState<ProcessedProject[]>([]);
  const [activeVersionIdx, setActiveVersionIdx] = useState<number>(0);

  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportQuality, setExportQuality] = useState<1080 | 720>(1080);
  const [exportDoneNotice, setExportDoneNotice] = useState<boolean>(false);
  const [showTranscript, setShowTranscript] = useState<boolean>(false);
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordValue, setEditingWordValue] = useState<string>('');
  const exportAbortRef = useRef<AbortController | null>(null);

  const activeProject = versions[activeVersionIdx] ?? null;

  const handleStartEditing = async (files: File[]) => {
    setErrorMessage(null);
    setExportDoneNotice(false);
    setShowTranscript(false);
    setProcessingFileName(
      files.length > 1
        ? `${files.length} clips (${files[0].name} + more)`
        : files[0]?.name ?? 'video'
    );
    setProgress({
      stage: 'validating',
      percent: 5,
      message: 'Starting local analysis...',
    });

    try {
      const processed = await processRawVideos(
        files,
        {
          vibe,
          aspectRatio,
          languageMode,
          captionsEnabled,
          autoChaptersEnabled,
          channelBranding,
        },
        (next) => setProgress(next)
      );
      setVersions([processed]);
      setActiveVersionIdx(0);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to process video.'
      );
      setProgress({ stage: 'idle', percent: 0, message: '' });
    }
  };

  const handleRegenerateWithFeedback = (feedbackText: string) => {
    if (!activeProject) return;
    setExportDoneNotice(false);
    const nextVersionNumber = versions.length + 1;
    const regenerated = regenerateProjectWithFeedback(
      activeProject,
      feedbackText,
      nextVersionNumber
    );
    setVibe(regenerated.edl.vibe);
    setAspectRatio(regenerated.edl.aspectRatio);
    setVersions((prev) => [...prev, regenerated]);
    setActiveVersionIdx(versions.length);
  };

  const handleCaptionStyleChange = (style: CaptionStyle) => {
    if (!activeProject) return;
    setVersions((prev) =>
      prev.map((proj, idx) =>
        idx === activeVersionIdx
          ? instantUpdateCaptionStyle(proj, style)
          : proj
      )
    );
  };

  const handleDirectorPatch = (patch: Partial<DirectorSettings>) => {
    if (!activeProject) return;
    setVersions((prev) =>
      prev.map((proj, idx) =>
        idx === activeVersionIdx
          ? instantUpdateDirectorSettings(proj, patch)
          : proj
      )
    );
  };

  const handleCommitWordEdit = (wordId: string) => {
    if (!activeProject) return;
    if (editingWordValue.trim()) {
      setVersions((prev) =>
        prev.map((proj, idx) =>
          idx === activeVersionIdx
            ? instantEditTranscriptWord(proj, wordId, editingWordValue)
            : proj
        )
      );
    }
    setEditingWordId(null);
    setEditingWordValue('');
  };

  const handleExport = async () => {
    if (!activeProject || exportProgress) return;
    setErrorMessage(null);
    setExportDoneNotice(false);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const blob = await exportEditedMp4({
        videoUrls: activeProject.videoUrls,
        clipMetadatas: activeProject.clipMetadatas,
        metadata: activeProject.metadata,
        edl: activeProject.edl,
        editedPcm: activeProject.editedPcm,
        sampleRate: activeProject.sampleRate,
        fps: 30,
        maxDimension: exportQuality,
        signal: controller.signal,
        onProgress: (p) => setExportProgress(p),
      });

      const downloadUrl = URL.createObjectURL(blob);
      const baseName = activeProject.metadata.fileName.replace(/\.[^.]+$/, '');
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = `${baseName}-autocut-v${activeProject.edl.version}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 5000);

      setExportDoneNotice(true);
    } catch (err) {
      if ((err as Error).message !== 'Export cancelled.') {
        setErrorMessage(
          err instanceof Error ? err.message : 'MP4 export failed.'
        );
      }
    } finally {
      setExportProgress(null);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const handleReset = () => {
    exportAbortRef.current?.abort();
    versions[0]?.videoUrls?.forEach((u) => URL.revokeObjectURL(u));
    setVersions([]);
    setActiveVersionIdx(0);
    setErrorMessage(null);
    setExportProgress(null);
    setExportDoneNotice(false);
    setShowTranscript(false);
    setProgress({ stage: 'idle', percent: 0, message: '' });
  };

  const isProcessing =
    progress.stage !== 'idle' &&
    progress.stage !== 'ready' &&
    progress.stage !== 'error';

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Minimal Header */}
      <header className="w-full border-b border-zinc-900 px-5 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600 to-fuchsia-600 flex items-center justify-center shadow-md shadow-violet-950/40">
            <Scissors className="w-4 h-4 text-white" />
          </div>
          <span className="font-semibold tracking-tight text-white">
            AutoCut <span className="text-violet-400">Free</span>
          </span>
          <span className="hidden sm:inline-block ml-1 px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-400">
            v1.0 • 100% Local AI Editor
          </span>
        </div>

        {activeProject && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            New Video
          </button>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-10">
        {!activeProject && !isProcessing && (
          <DropzoneView
            vibe={vibe}
            aspectRatio={aspectRatio}
            languageMode={languageMode}
            captionsEnabled={captionsEnabled}
            autoChaptersEnabled={autoChaptersEnabled}
            channelBranding={channelBranding}
            capabilities={capabilities}
            errorMessage={errorMessage}
            onChangeVibe={setVibe}
            onChangeAspectRatio={setAspectRatio}
            onChangeLanguageMode={setLanguageMode}
            onChangeCaptionsEnabled={setCaptionsEnabled}
            onChangeAutoChaptersEnabled={setAutoChaptersEnabled}
            onChangeChannelBranding={setChannelBranding}
            onStartEditing={handleStartEditing}
          />
        )}

        {isProcessing && (
          <ProcessingView
            fileName={processingFileName}
            progress={progress}
          />
        )}

        {activeProject && !isProcessing && (
          <div className="w-full max-w-4xl mx-auto flex flex-col gap-5">
            {/* Live Preview Player */}
            <PreviewPlayer
              key={`${activeProject.metadata.id}-v${activeProject.edl.version}`}
              videoUrls={activeProject.videoUrls}
              clipMetadatas={activeProject.clipMetadatas}
              clipOffsetsSec={activeProject.clipOffsetsSec}
              metadata={activeProject.metadata}
              edl={activeProject.edl}
              rawPcm={activeProject.rawPcm}
              editedPcm={activeProject.editedPcm}
              sampleRate={activeProject.sampleRate}
            />

            {/* Optional Non-Blocking Whisper Warning */}
            {activeProject.transcriptionWarning && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{activeProject.transcriptionWarning}</span>
              </div>
            )}

            {/* Stats & Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-3">
                <Clock className="w-4 h-4 text-violet-400 shrink-0" />
                <div>
                  <p className="text-xs text-zinc-400">Trimmed</p>
                  <p className="text-sm font-semibold text-white">
                    {formatTime(activeProject.edl.outputDurationSec)}{' '}
                    <span className="text-xs font-normal text-emerald-400">
                      (-{activeProject.edl.audioStats.timeSavedSec}s)
                    </span>
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-3">
                <Volume2 className="w-4 h-4 text-fuchsia-400 shrink-0" />
                <div>
                  <p className="text-xs text-zinc-400">Audio Polish</p>
                  <p className="text-sm font-semibold text-white">
                    -{activeProject.edl.audioStats.noiseReductionDb} dB • -14 LUFS
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-3">
                <Captions className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <p className="text-xs text-zinc-400">Captions</p>
                  <p className="text-sm font-semibold text-white">
                    {activeProject.edl.transcriptWordCount > 0
                      ? `${activeProject.edl.transcriptWordCount} words`
                      : 'None'}
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-3">
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                <div>
                  <p className="text-xs text-zinc-400">AI Zooms</p>
                  <p className="text-sm font-semibold text-white">
                    {activeProject.edl.zoomCues.length} cues •{' '}
                    {(activeProject.processingTimeMs / 1000).toFixed(1)}s
                  </p>
                </div>
              </div>
            </div>

            {/* Action Bar: Caption Presets + Export + Instant Retry */}
            <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
              {/* Caption Preset Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 mr-1">
                    <Captions className="w-3.5 h-3.5" />
                    Captions:
                  </span>
                  {CAPTION_PRESETS.map((preset) => {
                    const active = activeProject.edl.captionStyle === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleCaptionStyleChange(preset.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          active
                            ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                            : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {activeProject.transcript && activeProject.transcript.words.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTranscript((s) => !s)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Fix Typos
                    {showTranscript ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              {/* Audio Library, Color Grading & Motion Graphics Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-800/80">
                {/* Free Audio Library Selector */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 mr-1">
                    <Music className="w-3.5 h-3.5 text-fuchsia-400" />
                    Audio Library:
                  </span>
                  {AUDIO_LIBRARY_TRACKS.map((track) => {
                    const active =
                      activeProject.edl.directorSettings.musicMood === track.id;
                    return (
                      <button
                        key={track.id}
                        type="button"
                        title={track.vibeHint}
                        onClick={() =>
                          handleDirectorPatch({
                            musicMood: track.id as MusicMood,
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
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

                {/* Color Look & Motion Graphics Toggle */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-amber-400" />
                    <select
                      aria-label="Color grading preset"
                      value={activeProject.edl.directorSettings.colorGrade}
                      onChange={(e) =>
                        handleDirectorPatch({
                          colorGrade: e.target.value as ColorGradePreset,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-950 border border-zinc-800 text-zinc-200 outline-none focus:border-violet-500"
                    >
                      {COLOR_GRADE_PRESETS.map((c) => (
                        <option key={c.id} value={c.id}>
                          Color: {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleDirectorPatch({
                        motionGraphicsEnabled:
                          !activeProject.edl.directorSettings.motionGraphicsEnabled,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                      activeProject.edl.directorSettings.motionGraphicsEnabled
                        ? 'bg-sky-500/15 border-sky-500/60 text-sky-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Motion Graphics
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleDirectorPatch({
                        autoChaptersEnabled:
                          !activeProject.edl.directorSettings.autoChaptersEnabled,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                      activeProject.edl.directorSettings.autoChaptersEnabled
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    <SplitSquareHorizontal className="w-3.5 h-3.5" />
                    Auto Parts
                  </button>
                </div>
              </div>

              {/* Live Channel Intro Branding Row */}
              <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-zinc-800/80">
                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                  <Tv className="w-3.5 h-3.5 text-fuchsia-400" />
                  Channel Intro:
                </span>
                <input
                  type="text"
                  value={activeProject.edl.directorSettings.channelBranding.channelName}
                  onChange={(e) =>
                    handleDirectorPatch({
                      channelBranding: {
                        ...activeProject.edl.directorSettings.channelBranding,
                        channelName: e.target.value,
                      },
                    })
                  }
                  placeholder="Channel Name..."
                  className="px-2.5 py-1 rounded-lg text-xs bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-zinc-100 placeholder:text-zinc-500 outline-none w-36"
                />
                <input
                  type="text"
                  value={activeProject.edl.directorSettings.channelBranding.tagline}
                  onChange={(e) =>
                    handleDirectorPatch({
                      channelBranding: {
                        ...activeProject.edl.directorSettings.channelBranding,
                        tagline: e.target.value,
                      },
                    })
                  }
                  placeholder="Tagline (optional)..."
                  className="px-2.5 py-1 rounded-lg text-xs bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-zinc-100 placeholder:text-zinc-500 outline-none w-44"
                />
                <select
                  aria-label="Channel intro animation style"
                  value={activeProject.edl.directorSettings.channelBranding.introStyle}
                  onChange={(e) =>
                    handleDirectorPatch({
                      channelBranding: {
                        ...activeProject.edl.directorSettings.channelBranding,
                        introStyle: e.target.value as IntroAnimationStyle,
                      },
                    })
                  }
                  className="px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-950 border border-zinc-800 text-zinc-200 outline-none focus:border-violet-500"
                >
                  {INTRO_ANIMATION_STYLES.map((s) => (
                    <option key={s.id} value={s.id}>
                      Intro: {s.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Collapsible Quick Transcript Typo Fixer */}
              {showTranscript && activeProject.transcript && (
                <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 max-h-40 overflow-y-auto">
                  <p className="text-[11px] text-zinc-500 mb-2">
                    Click any word to fix a caption typo (updates preview & export instantly):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {activeProject.transcript.words.map((word) =>
                      editingWordId === word.id ? (
                        <input
                          key={word.id}
                          type="text"
                          autoFocus
                          value={editingWordValue}
                          onChange={(e) => setEditingWordValue(e.target.value)}
                          onBlur={() => handleCommitWordEdit(word.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleCommitWordEdit(word.id);
                            if (e.key === 'Escape') setEditingWordId(null);
                          }}
                          className="px-2 py-0.5 text-xs rounded bg-violet-950 border border-violet-500 text-white outline-none w-24"
                        />
                      ) : (
                        <button
                          key={word.id}
                          type="button"
                          onClick={() => {
                            setEditingWordId(word.id);
                            setEditingWordValue(word.text);
                          }}
                          className="px-1.5 py-0.5 text-xs rounded bg-zinc-900 hover:bg-violet-600/30 border border-zinc-800 hover:border-violet-500/50 text-zinc-200 transition-colors"
                        >
                          {word.text}
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm font-medium text-zinc-100">
                  {activeProject.edl.summary}
                </p>

                {/* Primary Export CTA + Resolution Selector */}
                <div className="flex items-center gap-2 shrink-0">
                  {!exportProgress && (
                    <select
                      aria-label="Export quality"
                      value={exportQuality}
                      onChange={(e) =>
                        setExportQuality(Number(e.target.value) as 1080 | 720)
                      }
                      className="px-2.5 py-2.5 rounded-xl text-xs font-medium bg-zinc-950 border border-zinc-800 text-zinc-200 outline-none focus:border-violet-500"
                    >
                      <option value={1080}>1080p HD</option>
                      <option value={720}>720p Fast</option>
                    </select>
                  )}
                  {exportProgress ? (
                    <button
                      type="button"
                      onClick={handleCancelExport}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
                    >
                      <X className="w-4 h-4" />
                      Cancel ({exportProgress.percent}%)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleExport}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white shadow-lg shadow-violet-950/40 transition-all"
                    >
                      <Download className="w-4 h-4" />
                      Export Publish-Ready MP4
                    </button>
                  )}
                </div>
              </div>

              {/* Export Progress Bar with Live ETA */}
              {exportProgress && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-zinc-400">
                    <span>
                      Hardware encoding {exportQuality}p MP4 ({exportProgress.currentFrame}/
                      {exportProgress.totalFrames} frames)
                    </span>
                    <span>
                      {exportProgress.fpsSpeed > 0
                        ? `${exportProgress.fpsSpeed} fps • ~${Math.max(
                            1,
                            Math.ceil(
                              (exportProgress.totalFrames -
                                exportProgress.currentFrame) /
                                exportProgress.fpsSpeed
                            )
                          )}s left`
                        : exportProgress.phase}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-violet-500 to-emerald-400 transition-all duration-150"
                      style={{ width: `${exportProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {exportDoneNotice && (
                <div className="inline-flex items-center gap-2 text-xs text-emerald-400 font-medium">
                  <Check className="w-4 h-4" />
                  MP4 downloaded with baked animated captions & enhanced audio!
                </div>
              )}

              {errorMessage && (
                <div className="text-xs text-rose-400">{errorMessage}</div>
              )}
            </div>

            {/* Feedback-Driven Regeneration & Version History Panel */}
            <FeedbackPanel
              versions={versions}
              activeVersionIdx={activeVersionIdx}
              onSelectVersion={setActiveVersionIdx}
              onRegenerate={handleRegenerateWithFeedback}
            />
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
