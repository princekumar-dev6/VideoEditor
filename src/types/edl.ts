export type EditVibe = 'auto' | 'energetic' | 'minimal' | 'cinematic' | 'podcast';

export type SpeechLanguageMode = 'auto-to-en' | 'hi-to-en' | 'en';

export type AspectRatioOption = 'original' | '9:16' | '1:1' | '16:9';

export type CaptionStyle =
  | 'bold-pop'
  | 'karaoke-pill'
  | 'clean-minimal'
  | 'neon-glow'
  | 'none';

export type IntroAnimationStyle =
  | 'mosh-prism'
  | 'minimal-bold'
  | 'neon-pulse'
  | 'cinematic-reveal'
  | 'kinetic-slide';

export type ZoomIntensity = 'none' | 'subtle' | 'normal' | 'dynamic';
export type ZoomFrequency = 'none' | 'low' | 'normal' | 'high';
export type CutPacing = 'tight' | 'balanced' | 'relaxed' | 'uncut';
export type CaptionPosition = 'lower' | 'center' | 'upper';

export type MusicMood =
  | 'none'
  | 'lofi'
  | 'upbeat'
  | 'cinematic'
  | 'tech'
  | 'corporate';

export type VoiceProfile = 'studio-podcast' | 'movie-warm' | 'natural-clean';

export interface TrimmedClipRange {
  id: string;
  clipIndex: number;
  fileName: string;
  startSec: number;
  endSec: number;
  excluded?: boolean;
}

export interface CustomChapter {
  id: string;
  /** Timestamp (seconds) on the combined pre-edit kept timeline */
  timeSec: number;
  title: string;
}

export type ColorGradePreset =
  | 'natural'
  | 'crisp'
  | 'warm'
  | 'cinematic'
  | 'vibrant';

export type WallpaperStyle =
  | 'aurora-violet'
  | 'sunset-mesh'
  | 'ocean-glass'
  | 'midnight-slate'
  | 'emerald-glow'
  | 'blurred-video';

export interface ScreenStudioSettings {
  enabled: boolean;
  wallpaper: WallpaperStyle;
  paddingRatio: number; // 0.05..0.14
  cornerRadius: number; // px at 1080p scale
  windowChrome: boolean;
}

export interface ZoomTargetCue {
  id: string;
  outputStart: number;
  outputEnd: number;
  /** Normalized horizontal click coordinate (0..1) */
  focusX: number;
  /** Normalized vertical click coordinate (0..1) */
  focusY: number;
  /** Target zoom multiplier (1.4..2.2) */
  zoom: number;
}

export type SfxType = 'whoosh' | 'pop' | 'ding' | 'riser';

export type MotionGraphicType = 'hook-title' | 'stat-callout' | 'lower-third';

export type BRollPlacementStyle = 'pip-card' | 'fullscreen-fade';

export interface BRollAsset {
  id: string;
  kind: 'image' | 'video';
  name: string;
  url: string;
  keywords: string[];
}

export interface BRollCue {
  id: string;
  assetId: string;
  assetUrl: string;
  assetKind: 'image' | 'video';
  label: string;
  outputStart: number;
  outputEnd: number;
  style: BRollPlacementStyle;
  matchedKeyword?: string;
}

export interface ChannelBranding {
  channelName: string;
  tagline: string;
  introStyle: IntroAnimationStyle;
  primaryColor?: string;
  accentColor?: string;
  logoDataUrl?: string;
  showWatermark?: boolean;
  outroEnabled?: boolean;
  outroCta?: string;
  outroHandle?: string;
}

export interface DirectorSettings {
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  captionsEnabled: boolean;
  captionStyle: CaptionStyle;
  captionScale: number; // 0.75..1.35
  captionPosition: CaptionPosition;
  captionWordsPerPhrase: number; // 2..5
  zoomIntensity: ZoomIntensity;
  zoomFrequency: ZoomFrequency;
  cutPacing: CutPacing;
  removeFillersEnabled: boolean;
  removeRetakesEnabled: boolean;
  musicMood: MusicMood;
  musicVolume: number; // 0.05..0.45
  voiceProfile: VoiceProfile;
  sfxEnabled: boolean;
  colorGrade: ColorGradePreset;
  motionGraphicsEnabled: boolean;
  progressBarEnabled: boolean;
  transitionsEnabled: boolean;
  autoChaptersEnabled: boolean;
  customChapters: CustomChapter[];
  channelBranding: ChannelBranding;
  screenStudio: ScreenStudioSettings;
  zoomTargets: ZoomTargetCue[];
  brollEnabled: boolean;
  brollStyle: BRollPlacementStyle;
  variationSeed: number;
}

export interface VideoMetadata {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  durationSec: number;
  width: number;
  height: number;
  estimatedFps: number;
}

export type TimelineSegmentKind = 'video' | 'intro' | 'chapter' | 'outro';

export interface SpeechSegment {
  id: string;
  /** Segment type: video footage, full-screen channel intro, or full-screen chapter card */
  kind?: TimelineSegmentKind;
  /** Which source video clip this segment belongs to (0-based for multi-clip merge) */
  clipIndex?: number;
  /** Start time in the source video clip (seconds) */
  sourceStart: number;
  /** End time in the source video clip (seconds) */
  sourceEnd: number;
  /** Optional start time in the concatenated kept-audio PCM buffer (seconds) */
  audioSourceStart?: number;
  /** Optional end time in the concatenated kept-audio PCM buffer (seconds) */
  audioSourceEnd?: number;
  /** Start time in the edited output timeline (seconds) */
  outputStart: number;
  /** End time in the edited output timeline (seconds) */
  outputEnd: number;
  /** Average RMS energy of this speech segment (0..1) */
  energy: number;
  /** Optional subtle zoom factor (1.0 = no zoom) */
  zoom?: number;
  /** Title text for 'chapter' or 'intro' blocks */
  cardTitle?: string;
  /** Subtitle / part label (e.g. "PART 01") */
  cardSubtitle?: string;
  /** Original raw timestamp where user placed this custom chapter (for tooltip reference) */
  rawChapterTimeSec?: number;
}

export interface TranscriptWord {
  id: string;
  text: string;
  /** Start timestamp in the combined raw timeline (seconds) */
  start: number;
  /** End timestamp in the combined raw timeline (seconds) */
  end: number;
  isEmphasis?: boolean;
}

export interface TranscriptData {
  words: TranscriptWord[];
  fullText: string;
  modelId: string;
  device: 'webgpu' | 'wasm';
}

export interface CaptionWord {
  id: string;
  text: string;
  /** Start timestamp in the edited output timeline (seconds) */
  outputStart: number;
  /** End timestamp in the edited output timeline (seconds) */
  outputEnd: number;
  isEmphasis?: boolean;
}

export interface CaptionPhrase {
  id: string;
  words: CaptionWord[];
  outputStart: number;
  outputEnd: number;
}

export interface ZoomCue {
  id: string;
  outputStart: number;
  outputEnd: number;
  targetZoom: number;
  reason: string;
}

export interface MotionGraphicCue {
  id: string;
  type: MotionGraphicType;
  outputStart: number;
  outputEnd: number;
  title: string;
  subtitle?: string;
  accentColor: string;
}

export interface SfxCue {
  id: string;
  type: SfxType;
  outputTime: number;
  gain: number;
}

export interface TransitionCue {
  id: string;
  outputTime: number;
  durationSec: number;
  style: 'light-leak' | 'flash-fade';
}

export interface ReframeKeyframe {
  /** Timestamp in raw source video (seconds) */
  sourceTime: number;
  /** Horizontal focal center (0 = left edge, 0.5 = center, 1 = right edge) */
  focusX: number;
  /** Vertical focal center (0 = top, 0.5 = center, 1 = bottom) */
  focusY: number;
  /** Detection confidence (0..1) */
  confidence: number;
}

export interface AudioEnhancementStats {
  noiseFloorDb: number;
  noiseReductionDb: number;
  originalLufs: number;
  targetLufs: number;
  gainAppliedDb: number;
  silencesRemovedCount: number;
  fillersRemovedCount?: number;
  retakesRemovedCount?: number;
  timeSavedSec: number;
  peakAmplitude: number;
}

export interface ViralShortCandidate {
  id: string;
  rank: number;
  title: string;
  /** Start/end timestamps in the edited full-video speech timeline (seconds) */
  startSec: number;
  endSec: number;
  durationSec: number;
  viralityScore: number; // 0..100
  reasons: string[];
  previewSnippet: string;
}

export interface EditDecisionList {
  version: number;
  createdAt: number;
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  captionStyle: CaptionStyle;
  directorSettings: DirectorSettings;
  sourceDurationSec: number;
  outputDurationSec: number;
  segments: SpeechSegment[];
  captions: CaptionPhrase[];
  zoomCues: ZoomCue[];
  motionGraphics: MotionGraphicCue[];
  sfxCues: SfxCue[];
  transitions: TransitionCue[];
  reframeTrack: ReframeKeyframe[];
  brollCues: BRollCue[];
  transcriptWordCount: number;
  audioStats: AudioEnhancementStats;
  /** Short human-readable summary of what this edit version did */
  summary: string;
  /** 1-line AI changelog describing what changed compared to the previous version */
  changelog?: string;
  /** User feedback prompt that produced this version */
  feedbackNote?: string;
}

export type PipelineStage =
  | 'idle'
  | 'validating'
  | 'caching'
  | 'extracting_audio'
  | 'cleaning_audio'
  | 'detecting_silences'
  | 'loading_whisper'
  | 'transcribing'
  | 'directing'
  | 'building_edl'
  | 'ready'
  | 'exporting'
  | 'error';

export interface PipelineProgress {
  stage: PipelineStage;
  percent: number;
  message: string;
  elapsedMs?: number;
}

export interface BrowserCapabilities {
  hasWebCodecs: boolean;
  hasWebGPU: boolean;
  hasOPFS: boolean;
  hasOffscreenCanvas: boolean;
}

export interface ExportProgress {
  phase: 'preparing' | 'encoding' | 'muxing' | 'done';
  percent: number;
  currentFrame: number;
  totalFrames: number;
  fpsSpeed: number;
}
