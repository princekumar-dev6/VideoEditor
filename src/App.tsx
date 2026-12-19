import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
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
  SlidersHorizontal,
  Monitor,
  Film,
  Flame,
  Image as ImageIcon,
  MessageSquareText,
} from 'lucide-react';
import type {
  AspectRatioOption,
  BRollCue,
  BRollPlacementStyle,
  CaptionStyle,
  ChannelBranding,
  ColorGradePreset,
  CustomChapter,
  DirectorSettings,
  EditVibe,
  ExportProgress,
  IntroAnimationStyle,
  MusicMood,
  PipelineProgress,
  ScreenStudioSettings,
  SpeechLanguageMode,
  TrimmedClipRange,
  ViralShortCandidate,
  VoiceProfile,
  ZoomTargetCue,
} from './types/edl';
import {
  detectBrowserCapabilities,
  inspectVideoMetadata,
} from './engine/videoValidator';
import {
  buildViralShortProject,
  instantEditTranscriptWord,
  instantUpdateCaptionStyle,
  instantUpdateDirectorSettings,
  processRawVideos,
  regenerateProjectWithFeedback,
  type ProcessedProject,
} from './engine/pipelineRunner';
import { extractViralShortCandidates } from './engine/viralShortsExtractor';
import { AUDIO_LIBRARY_TRACKS } from './engine/audioLibrary';
import { COLOR_GRADE_PRESETS } from './engine/visualEffects';
import { INTRO_ANIMATION_STYLES } from './engine/introAndChapterRenderer';
import { loadSavedBrandKit, saveBrandKit } from './engine/brandKitStore';
import {
  DEFAULT_SCREEN_STUDIO,
  WALLPAPER_PRESETS,
} from './engine/screenStudioRenderer';
import { formatTime } from './engine/edlUtils';
import { DropzoneView } from './components/DropzoneView';
import type { StagedClip } from './components/PreEditStudio';
import { ProcessingView } from './components/ProcessingView';

const PreEditStudio = lazy(() =>
  import('./components/PreEditStudio').then((m) => ({
    default: m.PreEditStudio,
  }))
);
const PreviewPlayer = lazy(() =>
  import('./components/PreviewPlayer').then((m) => ({
    default: m.PreviewPlayer,
  }))
);
const FeedbackPanel = lazy(() =>
  import('./components/FeedbackPanel').then((m) => ({
    default: m.FeedbackPanel,
  }))
);
const ViralShortsPanel = lazy(() =>
  import('./components/ViralShortsPanel').then((m) => ({
    default: m.ViralShortsPanel,
  }))
);
const BRollPanel = lazy(() =>
  import('./components/BRollPanel').then((m) => ({ default: m.BRollPanel }))
);
const ThumbnailGeneratorPanel = lazy(() =>
  import('./components/ThumbnailGeneratorPanel').then((m) => ({
    default: m.ThumbnailGeneratorPanel,
  }))
);

const CAPTION_PRESETS: Array<{ id: CaptionStyle; label: string }> = [
  { id: 'bold-pop', label: 'Bold Pop' },
  { id: 'karaoke-pill', label: 'Karaoke Pill' },
  { id: 'clean-minimal', label: 'Clean Minimal' },
  { id: 'neon-glow', label: 'Neon Glow' },
  { id: 'none', label: 'Off' },
];

type EditorStudioTab =
  | 'style'
  | 'broll'
  | 'shorts'
  | 'thumbnails'
  | 'feedback';

export function App() {
  const capabilities = useMemo(() => detectBrowserCapabilities(), []);

  // Pre-Edit Studio staged state (Step 2)
  const [stagedClips, setStagedClips] = useState<StagedClip[]>([]);
  const [ranges, setRanges] = useState<TrimmedClipRange[]>([]);
  const [customChapters, setCustomChapters] = useState<CustomChapter[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);

  // User-chosen studio options (configurable BEFORE editing!)
  const [vibe, setVibe] = useState<EditVibe>('auto');
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>('original');
  const [languageMode, setLanguageMode] =
    useState<SpeechLanguageMode>('hi-to-en');
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(true);
  const [autoChaptersEnabled, setAutoChaptersEnabled] = useState<boolean>(true);
  const [musicMood, setMusicMood] = useState<MusicMood>('lofi');
  const [voiceProfile, setVoiceProfile] =
    useState<VoiceProfile>('studio-podcast');
  const [colorGrade, setColorGrade] = useState<ColorGradePreset>('crisp');
  const [channelBranding, setChannelBranding] = useState<ChannelBranding>(() =>
    loadSavedBrandKit()
  );
  const [screenStudio, setScreenStudio] = useState<ScreenStudioSettings>(() => ({
    ...DEFAULT_SCREEN_STUDIO,
  }));
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);

  const handleUpdateBrandKit = (next: ChannelBranding) => {
    setChannelBranding(next);
    saveBrandKit(next);
  };

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [processingFileName, setProcessingFileName] = useState<string>('');
  const [progress, setProgress] = useState<PipelineProgress>({
    stage: 'idle',
    percent: 0,
    message: '',
  });

  const [versions, setVersions] = useState<ProcessedProject[]>([]);
  const [activeVersionIdx, setActiveVersionIdx] = useState<number>(0);
  const [activeShortProject, setActiveShortProject] =
    useState<ProcessedProject | null>(null);
  const [activeShortId, setActiveShortId] = useState<string | null>(null);

  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(
    null
  );
  const [exportQuality, setExportQuality] = useState<1080 | 720>(1080);
  const [exportDoneNotice, setExportDoneNotice] = useState<boolean>(false);
  const [showTranscript, setShowTranscript] = useState<boolean>(false);
  const [activeStudioTab, setActiveStudioTab] =
    useState<EditorStudioTab>('style');
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordValue, setEditingWordValue] = useState<string>('');
  const exportAbortRef = useRef<AbortController | null>(null);
  const stagedClipsRef = useRef<StagedClip[]>([]);
  stagedClipsRef.current = stagedClips;

  // Revoke any active Blob URLs if App unmounts
  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      stagedClipsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    };
  }, []);

  const mainProject = versions[activeVersionIdx] ?? null;
  const activeProject = activeShortProject ?? mainProject;

  const viralShortCandidates = useMemo(() => {
    if (!mainProject) return [];
    return extractViralShortCandidates(
      mainProject.baseVideoSegments,
      mainProject.transcript,
      5
    );
  }, [mainProject]);

  const handleSelectViralShort = (cand: ViralShortCandidate) => {
    if (!mainProject) return;
    setExportDoneNotice(false);
    const shortProj = buildViralShortProject(mainProject, cand);
    setActiveShortProject(shortProj);
    setActiveShortId(cand.id);
  };

  const handleReturnToFullVideo = () => {
    setActiveShortProject(null);
    setActiveShortId(null);
  };

  // Step 1 -> Step 2: Upload files & open Pre-Edit Studio
  const handleFilesUploaded = async (files: File[]) => {
    setErrorMessage(null);
    setIsLoadingFiles(true);
    try {
      const baseIdx = stagedClips.length;
      const newClips: StagedClip[] = [];
      const newRanges: TrimmedClipRange[] = [];

      for (let i = 0; i < files.length; i++) {
        const meta = await inspectVideoMetadata(files[i]);
        const url = URL.createObjectURL(files[i]);
        const clipIndex = baseIdx + i;
        newClips.push({ file: files[i], url, metadata: meta });
        newRanges.push({
          id: `range-${clipIndex}-${Date.now()}`,
          clipIndex,
          fileName: meta.fileName,
          startSec: 0,
          endSec: meta.durationSec,
        });
      }

      setStagedClips((prev) => [...prev, ...newClips]);
      setRanges((prev) => [...prev, ...newRanges]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to inspect video file.'
      );
    } finally {
      setIsLoadingFiles(false);
    }
  };

  // Step 2 -> Step 3 -> Step 4: Run AI Auto-Edit on kept split ranges & manual options
  const handleStartAutoEdit = async () => {
    if (stagedClips.length === 0) return;
    setErrorMessage(null);
    setExportDoneNotice(false);
    setShowTranscript(false);
    setProcessingFileName(
      stagedClips.length > 1
        ? `${stagedClips.length} merged clips`
        : stagedClips[0].metadata.fileName
    );
    setProgress({
      stage: 'validating',
      percent: 5,
      message: 'Starting local AI edit...',
    });

    try {
      const processed = await processRawVideos(
        stagedClips.map((c) => c.file),
        {
          vibe,
          aspectRatio,
          languageMode,
          captionsEnabled,
          autoChaptersEnabled,
          customChapters,
          musicMood,
          voiceProfile,
          colorGrade,
          channelBranding,
          screenStudio,
          customAudioFile,
          skipDenoiseForCustomAudio: Boolean(customAudioFile),
          keptRanges: ranges,
          preloadedClipMetadatas: stagedClips.map((c) => c.metadata),
          preloadedVideoUrls: stagedClips.map((c) => c.url),
        },
        (next) => setProgress(next)
      );
      setVersions([processed]);
      setActiveVersionIdx(0);
      setActiveShortProject(null);
      setActiveShortId(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to process video.'
      );
      setProgress({ stage: 'idle', percent: 0, message: '' });
    }
  };

  const handleBackToPreEdit = () => {
    exportAbortRef.current?.abort();
    setVersions([]);
    setActiveVersionIdx(0);
    setActiveShortProject(null);
    setActiveShortId(null);
    setExportProgress(null);
    setExportDoneNotice(false);
    setProgress({ stage: 'idle', percent: 0, message: '' });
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
    if (activeShortProject) {
      setActiveShortProject(instantUpdateCaptionStyle(activeShortProject, style));
      return;
    }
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
    if (patch.channelBranding) {
      handleUpdateBrandKit(patch.channelBranding);
    }
    if (activeShortProject) {
      setActiveShortProject(instantUpdateDirectorSettings(activeShortProject, patch));
      return;
    }
    setVersions((prev) =>
      prev.map((proj, idx) =>
        idx === activeVersionIdx
          ? instantUpdateDirectorSettings(proj, patch)
          : proj
      )
    );
  };

  const handleAddZoomTarget = (target: ZoomTargetCue) => {
    if (!activeProject) return;
    const nextTargets = [
      ...(activeProject.edl.directorSettings.zoomTargets ?? []),
      target,
    ].sort((a, b) => a.outputStart - b.outputStart);
    handleDirectorPatch({ zoomTargets: nextTargets });
  };

  const handleRemoveZoomTarget = (id: string) => {
    if (!activeProject) return;
    const nextTargets = (
      activeProject.edl.directorSettings.zoomTargets ?? []
    ).filter((t) => t.id !== id);
    handleDirectorPatch({ zoomTargets: nextTargets });
  };

  const handleUpdateBRollCues = (cues: BRollCue[]) => {
    if (!activeProject) return;
    if (activeShortProject) {
      setActiveShortProject({
        ...activeShortProject,
        edl: { ...activeShortProject.edl, brollCues: cues },
      });
      return;
    }
    setVersions((prev) =>
      prev.map((proj, idx) =>
        idx === activeVersionIdx
          ? { ...proj, edl: { ...proj.edl, brollCues: cues } }
          : proj
      )
    );
  };

  const handleChangeBRollStyle = (brollStyle: BRollPlacementStyle) => {
    handleDirectorPatch({ brollStyle });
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
      const { exportEditedMp4 } = await import('./engine/mp4Exporter');
      const blob = await exportEditedMp4({
        clipFiles: activeProject.files,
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

  const handleFullReset = () => {
    exportAbortRef.current?.abort();
    stagedClips.forEach((c) => URL.revokeObjectURL(c.url));
    setStagedClips([]);
    setRanges([]);
    setCustomChapters([]);
    setCustomAudioFile(null);
    setVersions([]);
    setActiveVersionIdx(0);
    setActiveShortProject(null);
    setActiveShortId(null);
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

  const isUploadScreen =
    stagedClips.length === 0 && !activeProject && !isProcessing;
  const isPreEditScreen =
    stagedClips.length > 0 && !activeProject && !isProcessing;

  if (isPreEditScreen) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-surface text-on-surface-variant font-label text-label-md">
            Loading Pre-Edit Studio...
          </div>
        }
      >
        <PreEditStudio
          stagedClips={stagedClips}
          ranges={ranges}
          customChapters={customChapters}
          vibe={vibe}
          aspectRatio={aspectRatio}
          languageMode={languageMode}
          captionsEnabled={captionsEnabled}
          autoChaptersEnabled={autoChaptersEnabled}
          musicMood={musicMood}
          voiceProfile={voiceProfile}
          colorGrade={colorGrade}
          channelBranding={channelBranding}
          screenStudio={screenStudio}
          customAudioFile={customAudioFile}
          errorMessage={errorMessage}
          onBackToUpload={handleFullReset}
          onChangeCustomAudioFile={setCustomAudioFile}
          onChangeRanges={setRanges}
          onChangeCustomChapters={setCustomChapters}
          onAddMoreFiles={handleFilesUploaded}
          onChangeVibe={setVibe}
          onChangeAspectRatio={setAspectRatio}
          onChangeLanguageMode={setLanguageMode}
          onChangeCaptionsEnabled={setCaptionsEnabled}
          onChangeAutoChaptersEnabled={setAutoChaptersEnabled}
          onChangeMusicMood={setMusicMood}
          onChangeVoiceProfile={setVoiceProfile}
          onChangeColorGrade={setColorGrade}
          onChangeChannelBranding={handleUpdateBrandKit}
          onChangeScreenStudio={setScreenStudio}
          onStartAutoEdit={handleStartAutoEdit}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body">
      {/* Top Studio Header */}
      <header className="w-full border-b border-outline-variant bg-surface-container-low">
        <div className="max-w-[1360px] mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-8 h-8 rounded-sm bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <span
                className="material-symbols-outlined text-[18px]"
                aria-hidden="true"
              >
                content_cut
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-headline text-title-md text-on-surface">
                AutoCut Free
              </span>
              <span
                className="hidden sm:inline text-outline-variant"
                aria-hidden="true"
              >
                /
              </span>
              <span className="hidden sm:inline-block font-label text-label-md text-on-surface-variant px-2 py-1 rounded-sm bg-surface-container border border-outline-variant">
                Pro Suite • 100% Free Local AI Editor
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isUploadScreen && (
              <span className="font-label text-label-md text-secondary inline-flex items-center gap-1 px-4 py-1 rounded-full bg-surface-container border border-outline-variant">
                <span
                  className="material-symbols-outlined text-[16px]"
                  aria-hidden="true"
                >
                  shield_lock
                </span>
                <span>On-Device Processing</span>
              </span>
            )}
            {activeProject && (
              <button
                type="button"
                onClick={handleBackToPreEdit}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-label-md font-label text-on-surface bg-surface-container-high hover:border-primary border border-outline-variant transition-colors duration-state-change"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-primary" />
                Back to Split &amp; Options
              </button>
            )}
            {(stagedClips.length > 0 || activeProject) && (
              <button
                type="button"
                onClick={handleFullReset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-label-md font-label text-on-surface-variant hover:text-on-surface bg-surface-container hover:bg-surface-container-high border border-outline-variant transition-colors duration-state-change"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Start Over
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 flex flex-col items-center justify-center ${
          isUploadScreen ? 'px-6 py-12' : 'px-4 py-8 sm:py-10'
        }`}
      >
        {/* Step 1: Clean Upload Screen */}
        {isUploadScreen && (
          <DropzoneView
            capabilities={capabilities}
            isLoadingFiles={isLoadingFiles}
            errorMessage={errorMessage}
            onFilesUploaded={handleFilesUploaded}
          />
        )}

        {/* Step 3: Smooth Chunked Processing */}
        {isProcessing && (
          <ProcessingView fileName={processingFileName} progress={progress} />
        )}

        {/* Step 4: Live Edited Preview, Feedback Regeneration & Export */}
        {activeProject && !isProcessing && (
          <div className="w-full max-w-4xl mx-auto flex flex-col gap-5">
            {activeShortId && (
              <div className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500/15 to-fuchsia-500/15 border border-amber-400/40 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-200">
                  Viewing Extracted 9:16 Viral Short — Ready to preview or export!
                </span>
                <button
                  type="button"
                  onClick={handleReturnToFullVideo}
                  className="px-3 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-100 font-semibold border border-zinc-700"
                >
                  Back to Full Video
                </button>
              </div>
            )}

            <Suspense
              fallback={
                <div className="w-full aspect-video rounded-md bg-surface-container-low border border-outline-variant flex items-center justify-center text-on-surface-variant font-label text-label-md">
                  Loading Preview Player...
                </div>
              }
            >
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
                onAddZoomTarget={handleAddZoomTarget}
                onRemoveZoomTarget={handleRemoveZoomTarget}
              />
            </Suspense>

            {activeProject.transcriptionWarning && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{activeProject.transcriptionWarning}</span>
              </div>
            )}

            {/* Stats Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-3">
                <Clock className="w-4 h-4 text-violet-400 shrink-0" />
                <div>
                  <p className="text-xs text-zinc-400">Edited Length</p>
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
                  <p className="text-xs text-zinc-400">Studio Voice</p>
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
                      : 'Off'}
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

            {/* Pinned Summary & Hardware MP4 Export Bar (Always 1 click away) */}
            <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm font-medium text-zinc-100">
                  {activeProject.edl.summary}
                </p>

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

              {exportProgress && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-zinc-400">
                    <span>
                      Hardware encoding {exportQuality}p MP4 (
                      {exportProgress.currentFrame}/{exportProgress.totalFrames}{' '}
                      frames)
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
                  MP4 downloaded with studio voice, intros, chapters &amp;
                  captions!
                </div>
              )}

              {errorMessage && (
                <div className="text-xs text-rose-400">{errorMessage}</div>
              )}
            </div>

            {/* Clean 5-Tab Studio Navigation Bar */}
            <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-zinc-900/90 border border-zinc-800">
              {(
                [
                  {
                    id: 'style' as const,
                    label: 'Style & Audio',
                    icon: SlidersHorizontal,
                    badge: null,
                  },
                  {
                    id: 'broll' as const,
                    label: 'B-Roll',
                    icon: Film,
                    badge:
                      (activeProject.edl.brollCues?.length ?? 0) > 0
                        ? String(activeProject.edl.brollCues.length)
                        : null,
                  },
                  {
                    id: 'shorts' as const,
                    label: 'Viral Shorts',
                    icon: Flame,
                    badge:
                      viralShortCandidates.length > 0
                        ? String(viralShortCandidates.length)
                        : null,
                  },
                  {
                    id: 'thumbnails' as const,
                    label: 'Thumbnails',
                    icon: ImageIcon,
                    badge: null,
                  },
                  {
                    id: 'feedback' as const,
                    label: 'AI Feedback',
                    icon: MessageSquareText,
                    badge: `v${activeProject.edl.version}`,
                  },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeStudioTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveStudioTab(tab.id)}
                    className={`flex-1 min-w-[115px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-violet-600/90 to-fuchsia-600/90 text-white shadow-md shadow-violet-950/40'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                    {tab.badge && (
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-zinc-800 text-zinc-300'
                        }`}
                      >
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Tab 1: Style & Audio */}
            {activeStudioTab === 'style' && (
              <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
                {/* Captions */}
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

                  {activeProject.transcript &&
                    activeProject.transcript.words.length > 0 && (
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

                {/* Audio Library + Volume Slider + Color & AI Toggles */}
                <div className="flex flex-col gap-3 pb-3 border-b border-zinc-800/80">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 mr-1">
                        <Music className="w-3.5 h-3.5 text-fuchsia-400" />
                        Music:
                      </span>
                      {AUDIO_LIBRARY_TRACKS.map((track) => {
                        const active =
                          activeProject.edl.directorSettings.musicMood ===
                          track.id;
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

                    {activeProject.edl.directorSettings.musicMood !== 'none' && (
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <span>Vol</span>
                        <input
                          type="range"
                          aria-label="Background music volume"
                          min={0.06}
                          max={0.42}
                          step={0.02}
                          value={activeProject.edl.directorSettings.musicVolume}
                          onChange={(e) =>
                            handleDirectorPatch({
                              musicVolume: parseFloat(e.target.value),
                            })
                          }
                          className="w-24 accent-fuchsia-500 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>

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
                            !activeProject.edl.directorSettings
                              .motionGraphicsEnabled,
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
                            !activeProject.edl.directorSettings
                              .autoChaptersEnabled,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        activeProject.edl.directorSettings.autoChaptersEnabled
                          ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      <SplitSquareHorizontal className="w-3.5 h-3.5" />
                      Chapters
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleDirectorPatch({
                          removeFillersEnabled:
                            !activeProject.edl.directorSettings
                              .removeFillersEnabled,
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        activeProject.edl.directorSettings.removeFillersEnabled
                          ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                      }`}
                      title='Auto-remove spoken filler words ("um", "uh", "basically")'
                    >
                      Fillers Cut
                      {(activeProject.edl.audioStats.fillersRemovedCount ?? 0) >
                      0
                        ? ` (${activeProject.edl.audioStats.fillersRemovedCount})`
                        : ''}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleDirectorPatch({
                          removeRetakesEnabled:
                            !activeProject.edl.directorSettings
                              .removeRetakesEnabled,
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        activeProject.edl.directorSettings.removeRetakesEnabled
                          ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                      }`}
                      title="Auto-remove repeated aborted sentence retakes"
                    >
                      Retakes Cut
                      {(activeProject.edl.audioStats.retakesRemovedCount ?? 0) >
                      0
                        ? ` (${activeProject.edl.audioStats.retakesRemovedCount})`
                        : ''}
                    </button>
                  </div>
                </div>

                {/* Live Screen Studio Wallpaper & Chrome Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleDirectorPatch({
                          screenStudio: {
                            ...activeProject.edl.directorSettings.screenStudio,
                            enabled:
                              !activeProject.edl.directorSettings.screenStudio
                                ?.enabled,
                          },
                        })
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                        activeProject.edl.directorSettings.screenStudio?.enabled
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      Screen Studio:{' '}
                      {activeProject.edl.directorSettings.screenStudio?.enabled
                        ? 'ON'
                        : 'OFF'}
                    </button>

                    {activeProject.edl.directorSettings.screenStudio
                      ?.enabled && (
                      <>
                        {WALLPAPER_PRESETS.map((wp) => {
                          const active =
                            activeProject.edl.directorSettings.screenStudio
                              .wallpaper === wp.id;
                          return (
                            <button
                              key={wp.id}
                              type="button"
                              title={wp.label}
                              onClick={() =>
                                handleDirectorPatch({
                                  screenStudio: {
                                    ...activeProject.edl.directorSettings
                                      .screenStudio,
                                    wallpaper: wp.id,
                                  },
                                })
                              }
                              className={`w-6 h-6 rounded-full border-2 transition-transform ${
                                active
                                  ? 'border-white scale-110'
                                  : 'border-zinc-700 hover:scale-105'
                              }`}
                              style={{ background: wp.previewCss }}
                            />
                          );
                        })}
                        <button
                          type="button"
                          onClick={() =>
                            handleDirectorPatch({
                              screenStudio: {
                                ...activeProject.edl.directorSettings
                                  .screenStudio,
                                windowChrome:
                                  !activeProject.edl.directorSettings
                                    .screenStudio.windowChrome,
                              },
                            })
                          }
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium border ${
                            activeProject.edl.directorSettings.screenStudio
                              .windowChrome
                              ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                              : 'bg-zinc-950 border-zinc-800 text-zinc-500'
                          }`}
                        >
                          macOS Bar
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Live Channel Intro Branding Row */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                    <Tv className="w-3.5 h-3.5 text-fuchsia-400" />
                    Channel Intro:
                  </span>
                  <input
                    type="text"
                    value={
                      activeProject.edl.directorSettings.channelBranding
                        .channelName
                    }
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
                    value={
                      activeProject.edl.directorSettings.channelBranding.tagline
                    }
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
                    value={
                      activeProject.edl.directorSettings.channelBranding
                        .introStyle
                    }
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
                  <button
                    type="button"
                    onClick={() =>
                      handleDirectorPatch({
                        channelBranding: {
                          ...activeProject.edl.directorSettings.channelBranding,
                          outroEnabled:
                            !activeProject.edl.directorSettings.channelBranding
                              .outroEnabled,
                        },
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                      activeProject.edl.directorSettings.channelBranding
                        .outroEnabled
                        ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-500'
                    }`}
                  >
                    Outro Card
                  </button>
                </div>

                {/* Collapsible Transcript Fixer */}
                {showTranscript && activeProject.transcript && (
                  <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 max-h-40 overflow-y-auto">
                    <p className="text-[11px] text-zinc-500 mb-2">
                      Click any word to fix a caption typo:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeProject.transcript.words.map((word) =>
                        editingWordId === word.id ? (
                          <input
                            key={word.id}
                            type="text"
                            autoFocus
                            value={editingWordValue}
                            onChange={(e) =>
                              setEditingWordValue(e.target.value)
                            }
                            onBlur={() => handleCommitWordEdit(word.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter')
                                handleCommitWordEdit(word.id);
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
              </div>
            )}

            {/* Tab 2–5 Lazy-Loaded Studio Panels */}
            <Suspense
              fallback={
                <div className="p-6 rounded-md bg-surface-container-low border border-outline-variant text-center text-on-surface-variant font-label text-label-md">
                  Loading panel...
                </div>
              }
            >
              {/* Tab 2: Auto B-Roll Overlay */}
              {activeStudioTab === 'broll' && (
                <BRollPanel
                  captions={activeProject.edl.captions}
                  totalDurationSec={activeProject.edl.outputDurationSec}
                  brollCues={activeProject.edl.brollCues ?? []}
                  brollStyle={
                    activeProject.edl.directorSettings.brollStyle ?? 'pip-card'
                  }
                  onUpdateCues={handleUpdateBRollCues}
                  onChangeStyle={handleChangeBRollStyle}
                />
              )}

              {/* Tab 3: OpusClip-Style Viral Shorts Extractor */}
              {activeStudioTab === 'shorts' && (
                <ViralShortsPanel
                  candidates={viralShortCandidates}
                  activeShortId={activeShortId}
                  onSelectShort={handleSelectViralShort}
                  onReturnToFullVideo={handleReturnToFullVideo}
                />
              )}

              {/* Tab 4: AI Sharpest-Frame Thumbnail Generator */}
              {activeStudioTab === 'thumbnails' && (
                <ThumbnailGeneratorPanel
                  videoUrl={activeProject.videoUrl}
                  durationSec={
                    activeProject.clipMetadatas[0]?.durationSec ??
                    activeProject.metadata.durationSec
                  }
                  fileName={activeProject.metadata.fileName}
                  transcript={activeProject.transcript}
                  branding={activeProject.edl.directorSettings.channelBranding}
                />
              )}

              {/* Tab 5: Feedback-Driven Regeneration */}
              {activeStudioTab === 'feedback' && (
                <FeedbackPanel
                  versions={versions}
                  activeVersionIdx={activeVersionIdx}
                  onSelectVersion={setActiveVersionIdx}
                  onRegenerate={handleRegenerateWithFeedback}
                />
              )}
            </Suspense>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
