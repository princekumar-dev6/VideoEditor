import type {
  AspectRatioOption,
  CaptionStyle,
  ChannelBranding,
  ColorGradePreset,
  CustomChapter,
  DirectorSettings,
  EditDecisionList,
  EditVibe,
  MusicMood,
  PipelineProgress,
  ReframeKeyframe,
  ScreenStudioSettings,
  SpeechLanguageMode,
  SpeechSegment,
  TranscriptData,
  TrimmedClipRange,
  VideoMetadata,
  ViralShortCandidate,
  VoiceProfile,
} from '../types/edl';
import { extractMonoAudioFromVideo } from './audioExtractor';
import {
  applyCompressionAndNormalize,
  applyStudioVoiceEnhancement,
  detectSpeechSegments,
  runAudioAndEdlPipeline,
  spliceEditedAudio,
} from './audioDsp';
import { applyDirectorToEdl } from './aiDirector';
import { mixVoiceWithAudioLibrary } from './audioLibrary';
import { interpretUserFeedback } from './feedbackEngine';
import { opfsCache } from './opfsCache';
import { resampleTo16kHz } from './resample';
import { applyRetakeAndFillerCuts } from './retakeAndFillerCutter';
import { analyzeVideoReframeTrack } from './smartReframe';
import {
  inspectVideoMetadata,
  MAX_VIDEO_DURATION_SEC,
  VideoValidationError,
} from './videoValidator';
import type {
  AudioWorkerError,
  AudioWorkerProgress,
  AudioWorkerRequest,
  AudioWorkerSuccess,
} from './audioWorker';
import type {
  WhisperWorkerError,
  WhisperWorkerProgress,
  WhisperWorkerRequest,
  WhisperWorkerSuccess,
} from './whisperWorker';

export interface ProcessVideoOptions {
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  languageMode: SpeechLanguageMode;
  captionsEnabled: boolean;
  autoChaptersEnabled: boolean;
  removeFillersEnabled?: boolean;
  removeRetakesEnabled?: boolean;
  customChapters: CustomChapter[];
  musicMood: MusicMood;
  voiceProfile: VoiceProfile;
  colorGrade: ColorGradePreset;
  channelBranding: ChannelBranding;
  screenStudio?: ScreenStudioSettings;
  /** Optional externally cleaned audio file uploaded by user (.wav/.mp3/.m4a) */
  customAudioFile?: File | null;
  /** Skip RNNoise when user already cleaned audio externally (e.g., Adobe Podcast) */
  skipDenoiseForCustomAudio?: boolean;
  /** Optional split/trimmed ranges from Pre-Edit Studio */
  keptRanges?: TrimmedClipRange[];
  /** Optional pre-inspected clip metadatas + URLs from Pre-Edit Studio */
  preloadedClipMetadatas?: VideoMetadata[];
  preloadedVideoUrls?: string[];
}

export interface ProcessedProject {
  files: File[];
  file: File;
  videoUrls: string[];
  videoUrl: string;
  clipMetadatas: VideoMetadata[];
  metadata: VideoMetadata;
  clipOffsetsSec: number[];
  keptRanges: TrimmedClipRange[];
  rangeAudioOffsetsSec: number[];
  sampleRate: number;
  rawPcm: Float32Array;
  cleanedPcm: Float32Array;
  /** Silence-cut video segments BEFORE retake/filler removal (allows instant toggle) */
  rawBaseVideoSegments: SpeechSegment[];
  /** Active video segments AFTER optional retake/filler removal */
  baseVideoSegments: SpeechSegment[];
  voiceEditedPcm: Float32Array;
  editedPcm: Float32Array;
  transcript: TranscriptData | null;
  transcriptionWarning?: string;
  edl: EditDecisionList;
  processingTimeMs: number;
}

function buildFinalMixedAudio(
  voiceEditedPcm: Float32Array,
  sampleRate: number,
  edl: EditDecisionList
): Float32Array {
  return mixVoiceWithAudioLibrary(
    voiceEditedPcm,
    sampleRate,
    edl.directorSettings.musicMood,
    edl.directorSettings.musicVolume,
    edl.sfxCues,
    edl.directorSettings.sfxEnabled
  );
}

function runAudioWorker(
  pcm: Float32Array,
  options: AudioWorkerRequest['options'],
  onProgress: (p: PipelineProgress) => void
): Promise<AudioWorkerSuccess> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./audioWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (
      event: MessageEvent<
        AudioWorkerProgress | AudioWorkerSuccess | AudioWorkerError
      >
    ) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        onProgress({
          stage: msg.stage,
          percent: Math.min(50, msg.percent),
          message: msg.message,
        });
      } else if (msg.type === 'done') {
        worker.terminate();
        resolve(msg);
      } else if (msg.type === 'error') {
        worker.terminate();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error(err.message || 'Audio worker crashed.'));
    };

    const transferable = new Float32Array(pcm);
    worker.postMessage(
      { pcm: transferable, options } satisfies AudioWorkerRequest,
      [transferable.buffer]
    );
  });
}

let persistentWhisperWorker: Worker | null = null;

function getWhisperWorker(): Worker {
  if (!persistentWhisperWorker) {
    persistentWhisperWorker = new Worker(
      new URL('./whisperWorker.ts', import.meta.url),
      { type: 'module' }
    );
  }
  return persistentWhisperWorker;
}

function runWhisperWorker(
  audio16k: Float32Array,
  languageMode: SpeechLanguageMode,
  onProgress: (p: PipelineProgress) => void
): Promise<TranscriptData> {
  return new Promise((resolve, reject) => {
    const worker = getWhisperWorker();

    const handleMessage = (
      event: MessageEvent<
        WhisperWorkerProgress | WhisperWorkerSuccess | WhisperWorkerError
      >
    ) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        onProgress({
          stage: msg.stage,
          percent: msg.percent,
          message: msg.message,
        });
      } else if (msg.type === 'done') {
        cleanup();
        resolve(msg.transcript);
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    const handleError = (err: ErrorEvent) => {
      cleanup();
      persistentWhisperWorker?.terminate();
      persistentWhisperWorker = null;
      reject(new Error(err.message || 'Whisper worker crashed.'));
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    const transferable = new Float32Array(audio16k);
    worker.postMessage(
      { audio16k: transferable, languageMode } satisfies WhisperWorkerRequest,
      [transferable.buffer]
    );
  });
}

/**
 * Runs silence detection per kept TrimmedClipRange so every resulting SpeechSegment
 * stores both exact clip video timestamps (sourceStart/sourceEnd) AND exact kept-audio
 * timestamps (audioSourceStart/audioSourceEnd).
 */
function buildPerRangeVideoSegments(
  cleanedPcm: Float32Array,
  sampleRate: number,
  keptRanges: TrimmedClipRange[],
  rangeAudioOffsetsSec: number[],
  vibe: EditVibe,
  cutPacing?: DirectorSettings['cutPacing']
): { segments: SpeechSegment[]; silencesRemovedCount: number } {
  const allSegments: SpeechSegment[] = [];
  let totalSilences = 0;
  let outputCursor = 0;

  for (let r = 0; r < keptRanges.length; r++) {
    const range = keptRanges[r];
    const rangeDur = Math.max(0.05, range.endSec - range.startSec);
    const audioBaseSec = rangeAudioOffsetsSec[r];
    const startSample = Math.floor(audioBaseSec * sampleRate);
    const endSample = Math.min(
      cleanedPcm.length,
      Math.floor((audioBaseSec + rangeDur) * sampleRate)
    );
    const rangePcm = cleanedPcm.subarray(startSample, endSample);

    const { segments, silencesRemovedCount } = detectSpeechSegments(
      rangePcm,
      sampleRate,
      rangeDur,
      vibe,
      cutPacing
    );
    totalSilences += silencesRemovedCount;

    for (const seg of segments) {
      const dur = Math.max(0.05, seg.sourceEnd - seg.sourceStart);
      allSegments.push({
        ...seg,
        id: `r${r}-${seg.id}`,
        kind: 'video',
        clipIndex: range.clipIndex,
        sourceStart: Math.round((range.startSec + seg.sourceStart) * 1000) / 1000,
        sourceEnd: Math.round((range.startSec + seg.sourceEnd) * 1000) / 1000,
        audioSourceStart: Math.round((audioBaseSec + seg.sourceStart) * 1000) / 1000,
        audioSourceEnd: Math.round((audioBaseSec + seg.sourceEnd) * 1000) / 1000,
        outputStart: Math.round(outputCursor * 1000) / 1000,
        outputEnd: Math.round((outputCursor + dur) * 1000) / 1000,
      });
      outputCursor += dur;
    }
  }

  return { segments: allSegments, silencesRemovedCount: totalSilences };
}

export async function processRawVideos(
  files: File[],
  options: ProcessVideoOptions,
  onProgress: (progress: PipelineProgress) => void
): Promise<ProcessedProject> {
  if (files.length === 0) {
    throw new VideoValidationError('Please select at least one video file.');
  }

  const startMs = performance.now();

  onProgress({
    stage: 'validating',
    percent: 6,
    message:
      files.length > 1
        ? `Preparing ${files.length} videos to merge (up to 30 min)...`
        : 'Inspecting video locally...',
  });

  const clipMetadatas: VideoMetadata[] =
    options.preloadedClipMetadatas &&
    options.preloadedClipMetadatas.length === files.length
      ? options.preloadedClipMetadatas
      : await Promise.all(files.map((f) => inspectVideoMetadata(f)));

  const keptRanges: TrimmedClipRange[] =
    options.keptRanges && options.keptRanges.length > 0
      ? options.keptRanges.filter((r) => !r.excluded && r.endSec - r.startSec >= 0.2)
      : clipMetadatas.map((m, idx) => ({
          id: `range-${idx}`,
          clipIndex: idx,
          fileName: m.fileName,
          startSec: 0,
          endSec: m.durationSec,
        }));

  if (keptRanges.length === 0) {
    throw new VideoValidationError(
      'All parts were removed. Please keep at least one part of the video.'
    );
  }

  const totalKeptDurationSec = keptRanges.reduce(
    (acc, r) => acc + Math.max(0, r.endSec - r.startSec),
    0
  );

  if (totalKeptDurationSec > MAX_VIDEO_DURATION_SEC + 2) {
    const mins = Math.floor(totalKeptDurationSec / 60);
    const secs = Math.round(totalKeptDurationSec % 60);
    throw new VideoValidationError(
      `Combined duration is ${mins}m ${secs}s. AutoCut supports up to 30 minutes total.`
    );
  }

  const primary = clipMetadatas[0];
  const rangeSig = keptRanges
    .map((r) => `${r.clipIndex}:${Math.round(r.startSec * 10)}-${Math.round(r.endSec * 10)}`)
    .join(',');
  const combinedId = `${clipMetadatas.map((m) => m.id).join('__')}__${rangeSig}`;
  const totalFileSize = clipMetadatas.reduce((a, m) => a + m.fileSize, 0);

  const metadata: VideoMetadata = {
    id: combinedId,
    fileName:
      files.length > 1
        ? `${primary.fileName.replace(/\.[^.]+$/, '')}-merged-${files.length}clips.mp4`
        : primary.fileName,
    fileSize: totalFileSize,
    mimeType: primary.mimeType,
    durationSec: totalKeptDurationSec,
    width: primary.width,
    height: primary.height,
    estimatedFps: primary.estimatedFps,
  };

  const ownsUrls = !options.preloadedVideoUrls;
  const videoUrls =
    options.preloadedVideoUrls &&
    options.preloadedVideoUrls.length === files.length
      ? options.preloadedVideoUrls
      : files.map((f) => URL.createObjectURL(f));

  try {
    let rawMonoPcm: Float32Array;
    let targetSampleRate = 48000;
    const rangeAudioOffsetsSec: number[] = [];

    if (options.customAudioFile) {
      onProgress({
        stage: 'extracting_audio',
        percent: 16,
        message: `Loading your uploaded clean audio (${options.customAudioFile.name})...`,
      });
      const customExt = await extractMonoAudioFromVideo(options.customAudioFile);
      targetSampleRate = customExt.sampleRate;
      const expectedSamples = Math.max(
        1,
        Math.round(totalKeptDurationSec * targetSampleRate)
      );
      rawMonoPcm = new Float32Array(expectedSamples);
      rawMonoPcm.set(
        customExt.monoPcm.subarray(0, Math.min(expectedSamples, customExt.monoPcm.length)),
        0
      );
      let cursorSec = 0;
      for (const r of keptRanges) {
        rangeAudioOffsetsSec.push(cursorSec);
        cursorSec += Math.max(0, r.endSec - r.startSec);
      }
    } else {
      onProgress({
        stage: 'extracting_audio',
        percent: 16,
        message: `Extracting audio for ${keptRanges.length} kept part(s) locally...`,
      });

      const neededClipIndices = Array.from(
        new Set(keptRanges.map((r) => r.clipIndex))
      );
      const extractedByClip = new Map<
        number,
        { monoPcm: Float32Array; sampleRate: number }
      >();

      for (const clipIdx of neededClipIndices) {
        const ext = await extractMonoAudioFromVideo(files[clipIdx]);
        if (extractedByClip.size === 0) targetSampleRate = ext.sampleRate;
        extractedByClip.set(clipIdx, ext);
      }

      let totalSamples = 0;
      const rangeSlices: Float32Array[] = [];
      for (const r of keptRanges) {
        const ext = extractedByClip.get(r.clipIndex)!;
        const s0 = Math.max(0, Math.floor(r.startSec * ext.sampleRate));
        const s1 = Math.min(
          ext.monoPcm.length,
          Math.floor(r.endSec * ext.sampleRate)
        );
        const slice = ext.monoPcm.subarray(s0, Math.max(s0, s1));
        rangeSlices.push(slice);
        totalSamples += slice.length;
      }

      rawMonoPcm = new Float32Array(totalSamples);
      let sampleCursor = 0;
      for (const slice of rangeSlices) {
        rangeAudioOffsetsSec.push(sampleCursor / targetSampleRate);
        rawMonoPcm.set(slice, sampleCursor);
        sampleCursor += slice.length;
      }
    }

    let cleanedPcm: Float32Array;
    let baseWorkerEdl: EditDecisionList;

    if (options.customAudioFile && options.skipDenoiseForCustomAudio !== false) {
      onProgress({
        stage: 'cleaning_audio',
        percent: 42,
        message: 'Applying loudness leveling to your uploaded clean audio...',
      });
      const voiced =
        options.voiceProfile !== 'natural-clean'
          ? applyStudioVoiceEnhancement(
              rawMonoPcm,
              targetSampleRate,
              options.voiceProfile
            )
          : rawMonoPcm;
      const norm = applyCompressionAndNormalize(voiced, -14);
      cleanedPcm = norm.output;
      baseWorkerEdl = {
        ...runAudioAndEdlPipeline(new Float32Array(0), {
          sampleRate: targetSampleRate,
          vibe: options.vibe,
          aspectRatio: options.aspectRatio,
          sourceDurationSec: totalKeptDurationSec,
          voiceProfile: options.voiceProfile,
        }).edl,
        audioStats: {
          noiseFloorDb: -60,
          noiseReductionDb: 0,
          originalLufs: norm.originalLufs,
          targetLufs: -14,
          gainAppliedDb: norm.gainAppliedDb,
          silencesRemovedCount: 0,
          timeSavedSec: 0,
          peakAmplitude: norm.peakAmplitude,
        },
      };
    } else {
      const workerResult = await runAudioWorker(
        rawMonoPcm,
        {
          sampleRate: targetSampleRate,
          vibe: options.vibe,
          aspectRatio: options.aspectRatio,
          sourceDurationSec: totalKeptDurationSec,
          voiceProfile: options.voiceProfile,
        },
        onProgress
      );
      cleanedPcm = workerResult.cleanedPcm;
      baseWorkerEdl = workerResult.edl;
    }

    const { segments: rawBaseVideoSegments, silencesRemovedCount } =
      buildPerRangeVideoSegments(
        cleanedPcm,
        targetSampleRate,
        keptRanges,
        rangeAudioOffsetsSec,
        options.vibe
      );

    // Transcription (skipped completely if Captions OFF!)
    let transcript: TranscriptData | null = null;
    let transcriptionWarning: string | undefined;

    if (options.captionsEnabled) {
      const customTag = options.customAudioFile
        ? `-${options.customAudioFile.name}-${options.customAudioFile.size}`
        : '';
      const transcriptCacheKey = `${metadata.id}${customTag}-transcript-${options.languageMode}.json`;
      transcript = await opfsCache.readJson<TranscriptData>(transcriptCacheKey);
      if (transcript && transcript.words.length === 0) {
        transcript = null;
      }

      if (!transcript) {
        try {
          onProgress({
            stage: 'loading_whisper',
            percent: 54,
            message: 'Preparing local Whisper speech model...',
          });
          const audio16k = resampleTo16kHz(cleanedPcm, targetSampleRate);
          transcript = await runWhisperWorker(
            audio16k,
            options.languageMode,
            onProgress
          );
          if (transcript.words.length > 0) {
            await opfsCache.writeJson(transcriptCacheKey, transcript);
          }
        } catch (err) {
          transcriptionWarning =
            err instanceof Error
              ? `Captions could not be generated: ${err.message}`
              : 'Captions could not be generated because local Whisper failed to load.';
          transcript = null;
        }
      } else {
        onProgress({
          stage: 'transcribing',
          percent: 82,
          message: 'Loaded cached transcript from OPFS!',
        });
      }
    }

    // Smart reframe track for primary clip
    let reframeTrack = await opfsCache.readJson<ReframeKeyframe[]>(
      `${primary.id}-reframe.json`
    );
    if (!reframeTrack) {
      try {
        reframeTrack = await analyzeVideoReframeTrack(
          videoUrls[0],
          primary.durationSec
        );
        await opfsCache.writeJson(`${primary.id}-reframe.json`, reframeTrack);
      } catch {
        reframeTrack = [];
      }
    }

    onProgress({
      stage: 'directing',
      percent: 90,
      message:
        'AI Director building intro, chapters, captions & studio audio mix...',
    });

    const removeFillers = options.removeFillersEnabled ?? true;
    const removeRetakes = options.removeRetakesEnabled ?? true;
    const cleanedTakes = applyRetakeAndFillerCuts(
      rawBaseVideoSegments,
      transcript,
      { removeFillers, removeRetakes }
    );
    const baseVideoSegments = cleanedTakes.segments;

    const videoDurationOnly = baseVideoSegments.reduce(
      (acc, s) => acc + (s.sourceEnd - s.sourceStart),
      0
    );
    const timeSavedSec = Math.max(
      0,
      Math.round((totalKeptDurationSec - videoDurationOnly) * 10) / 10
    );

    const baseEdl: EditDecisionList = {
      ...baseWorkerEdl,
      segments: baseVideoSegments,
      audioStats: {
        ...baseWorkerEdl.audioStats,
        silencesRemovedCount,
        fillersRemovedCount: cleanedTakes.fillersRemovedCount,
        retakesRemovedCount: cleanedTakes.retakesRemovedCount,
        timeSavedSec,
      },
      reframeTrack,
    };

    const directedEdl = applyDirectorToEdl(baseEdl, transcript, {
      vibe: options.vibe,
      aspectRatio: options.aspectRatio,
      captionsEnabled: options.captionsEnabled,
      autoChaptersEnabled: options.autoChaptersEnabled,
      removeFillersEnabled: removeFillers,
      removeRetakesEnabled: removeRetakes,
      customChapters: options.customChapters,
      musicMood: options.musicMood,
      voiceProfile: options.voiceProfile,
      colorGrade: options.colorGrade,
      channelBranding: options.channelBranding,
      ...(options.screenStudio ? { screenStudio: options.screenStudio } : {}),
    });

    const voiceEditedPcm = spliceEditedAudio(
      cleanedPcm,
      targetSampleRate,
      directedEdl.segments
    );

    const mixedPcm = buildFinalMixedAudio(
      voiceEditedPcm,
      targetSampleRate,
      directedEdl
    );

    const elapsedMs = Math.round(performance.now() - startMs);

    onProgress({
      stage: 'ready',
      percent: 100,
      message: 'Ready to preview!',
      elapsedMs,
    });

    return {
      files,
      file: files[0],
      videoUrls,
      videoUrl: videoUrls[0],
      clipMetadatas,
      metadata,
      clipOffsetsSec: rangeAudioOffsetsSec,
      keptRanges,
      rangeAudioOffsetsSec,
      sampleRate: targetSampleRate,
      rawPcm: rawMonoPcm,
      cleanedPcm,
      rawBaseVideoSegments,
      baseVideoSegments,
      voiceEditedPcm,
      editedPcm: mixedPcm,
      transcript,
      transcriptionWarning,
      edl: directedEdl,
      processingTimeMs: elapsedMs,
    };
  } catch (err) {
    if (ownsUrls) {
      videoUrls.forEach((u) => URL.revokeObjectURL(u));
    }
    throw err;
  }
}

export function regenerateProjectWithFeedback(
  project: ProcessedProject,
  feedbackText: string,
  nextVersion: number
): ProcessedProject {
  const currentSettings = project.edl.directorSettings;
  const interpreted = interpretUserFeedback(currentSettings, feedbackText);
  const { nextSettings, changelog } = interpreted;

  const pacingChanged = nextSettings.cutPacing !== currentSettings.cutPacing;
  const retakeToggleChanged =
    nextSettings.removeFillersEnabled !== currentSettings.removeFillersEnabled ||
    nextSettings.removeRetakesEnabled !== currentSettings.removeRetakesEnabled;

  let rawBaseVideoSegments = project.rawBaseVideoSegments;
  let baseVideoSegments = project.baseVideoSegments;
  let silencesRemovedCount = project.edl.audioStats.silencesRemovedCount;
  let fillersRemovedCount = project.edl.audioStats.fillersRemovedCount ?? 0;
  let retakesRemovedCount = project.edl.audioStats.retakesRemovedCount ?? 0;

  if (pacingChanged) {
    const cutResult = buildPerRangeVideoSegments(
      project.cleanedPcm,
      project.sampleRate,
      project.keptRanges,
      project.rangeAudioOffsetsSec,
      nextSettings.vibe,
      nextSettings.cutPacing
    );
    rawBaseVideoSegments = cutResult.segments;
    silencesRemovedCount = cutResult.silencesRemovedCount;
  }

  if (pacingChanged || retakeToggleChanged) {
    const cleanedTakes = applyRetakeAndFillerCuts(
      rawBaseVideoSegments,
      project.transcript,
      {
        removeFillers: nextSettings.removeFillersEnabled,
        removeRetakes: nextSettings.removeRetakesEnabled,
      }
    );
    baseVideoSegments = cleanedTakes.segments;
    fillersRemovedCount = cleanedTakes.fillersRemovedCount;
    retakesRemovedCount = cleanedTakes.retakesRemovedCount;
  }

  const videoDurationOnly = baseVideoSegments.reduce(
    (acc, s) => acc + (s.sourceEnd - s.sourceStart),
    0
  );
  const timeSavedSec = Math.max(
    0,
    Math.round((project.metadata.durationSec - videoDurationOnly) * 10) / 10
  );

  const baseNextEdl: EditDecisionList = {
    ...project.edl,
    version: nextVersion,
    createdAt: Date.now(),
    vibe: nextSettings.vibe,
    aspectRatio: nextSettings.aspectRatio,
    captionStyle: nextSettings.captionStyle,
    directorSettings: nextSettings,
    segments: baseVideoSegments,
    audioStats: {
      ...project.edl.audioStats,
      silencesRemovedCount,
      fillersRemovedCount,
      retakesRemovedCount,
      timeSavedSec,
    },
    feedbackNote: feedbackText.trim() || 'Alternate take',
    changelog,
  };

  const directedEdl = applyDirectorToEdl(
    baseNextEdl,
    project.transcript,
    nextSettings
  );

  const voiceEditedPcm = spliceEditedAudio(
    project.cleanedPcm,
    project.sampleRate,
    directedEdl.segments
  );

  const mixedPcm = buildFinalMixedAudio(
    voiceEditedPcm,
    project.sampleRate,
    directedEdl
  );

  return {
    ...project,
    rawBaseVideoSegments,
    baseVideoSegments,
    voiceEditedPcm,
    editedPcm: mixedPcm,
    edl: directedEdl,
  };
}

export function instantUpdateDirectorSettings(
  project: ProcessedProject,
  patch: Partial<DirectorSettings>
): ProcessedProject {
  const nextSettings: DirectorSettings = {
    ...project.edl.directorSettings,
    ...patch,
  };

  const retakeToggleChanged =
    patch.removeFillersEnabled !== undefined ||
    patch.removeRetakesEnabled !== undefined;

  let baseVideoSegments = project.baseVideoSegments;
  let fillersRemovedCount = project.edl.audioStats.fillersRemovedCount ?? 0;
  let retakesRemovedCount = project.edl.audioStats.retakesRemovedCount ?? 0;

  if (retakeToggleChanged) {
    const cleaned = applyRetakeAndFillerCuts(
      project.rawBaseVideoSegments,
      project.transcript,
      {
        removeFillers: nextSettings.removeFillersEnabled,
        removeRetakes: nextSettings.removeRetakesEnabled,
      }
    );
    baseVideoSegments = cleaned.segments;
    fillersRemovedCount = cleaned.fillersRemovedCount;
    retakesRemovedCount = cleaned.retakesRemovedCount;
  }

  const timelineChanged =
    retakeToggleChanged ||
    patch.autoChaptersEnabled !== undefined ||
    patch.customChapters !== undefined ||
    patch.channelBranding !== undefined;

  const updatedEdl = applyDirectorToEdl(
    {
      ...project.edl,
      segments: baseVideoSegments,
      audioStats: {
        ...project.edl.audioStats,
        fillersRemovedCount,
        retakesRemovedCount,
      },
    },
    project.transcript,
    nextSettings
  );

  const voiceEditedPcm = timelineChanged
    ? spliceEditedAudio(
        project.cleanedPcm,
        project.sampleRate,
        updatedEdl.segments
      )
    : project.voiceEditedPcm;

  const audioChanged =
    timelineChanged ||
    patch.musicMood !== undefined ||
    patch.musicVolume !== undefined ||
    patch.sfxEnabled !== undefined ||
    patch.motionGraphicsEnabled !== undefined ||
    patch.transitionsEnabled !== undefined;

  const mixedPcm = audioChanged
    ? buildFinalMixedAudio(voiceEditedPcm, project.sampleRate, updatedEdl)
    : project.editedPcm;

  return {
    ...project,
    baseVideoSegments,
    voiceEditedPcm,
    editedPcm: mixedPcm,
    edl: updatedEdl,
  };
}

/**
 * Builds a ready-to-preview & export 9:16 Vertical Viral Short from a ViralShortCandidate
 * in < 40ms using the cached audio & transcript of the full video!
 */
export function buildViralShortProject(
  fullProject: ProcessedProject,
  candidate: ViralShortCandidate
): ProcessedProject {
  const clippedSegments: SpeechSegment[] = [];
  let cursor = 0;
  let outCursor = 0;

  for (const seg of fullProject.baseVideoSegments) {
    const dur = Math.max(0.05, seg.sourceEnd - seg.sourceStart);
    const segStart = cursor;
    const segEnd = cursor + dur;
    cursor = segEnd;

    if (segEnd <= candidate.startSec || segStart >= candidate.endSec) {
      continue;
    }

    const trimHead = Math.max(0, candidate.startSec - segStart);
    const trimTail = Math.max(0, segEnd - candidate.endSec);
    const keepDur = dur - trimHead - trimTail;
    if (keepDur < 0.08) continue;

    const audioBase =
      typeof seg.audioSourceStart === 'number'
        ? seg.audioSourceStart
        : seg.sourceStart;

    clippedSegments.push({
      ...seg,
      id: `${candidate.id}-${seg.id}`,
      sourceStart: Math.round((seg.sourceStart + trimHead) * 1000) / 1000,
      sourceEnd: Math.round((seg.sourceEnd - trimTail) * 1000) / 1000,
      audioSourceStart: Math.round((audioBase + trimHead) * 1000) / 1000,
      audioSourceEnd:
        Math.round((audioBase + trimHead + keepDur) * 1000) / 1000,
      outputStart: Math.round(outCursor * 1000) / 1000,
      outputEnd: Math.round((outCursor + keepDur) * 1000) / 1000,
    });
    outCursor += keepDur;
  }

  const shortSettings: DirectorSettings = {
    ...fullProject.edl.directorSettings,
    vibe: 'energetic',
    aspectRatio: '9:16',
    captionsEnabled: fullProject.transcript !== null,
    captionStyle: 'bold-pop',
    autoChaptersEnabled: false,
    customChapters: [],
    channelBranding: {
      ...fullProject.edl.directorSettings.channelBranding,
      channelName: '', // Start viral short with immediate hook (no 2.6s intro delay!)
      outroEnabled: false,
    },
    musicMood:
      fullProject.edl.directorSettings.musicMood === 'none'
        ? 'upbeat'
        : fullProject.edl.directorSettings.musicMood,
    zoomIntensity: 'dynamic',
    zoomFrequency: 'high',
  };

  const directedEdl = applyDirectorToEdl(
    {
      ...fullProject.edl,
      version: 1,
      segments: clippedSegments,
    },
    fullProject.transcript,
    shortSettings
  );

  const voiceEditedPcm = spliceEditedAudio(
    fullProject.cleanedPcm,
    fullProject.sampleRate,
    directedEdl.segments
  );
  const mixedPcm = buildFinalMixedAudio(
    voiceEditedPcm,
    fullProject.sampleRate,
    directedEdl
  );

  return {
    ...fullProject,
    metadata: {
      ...fullProject.metadata,
      id: `${fullProject.metadata.id}-${candidate.id}`,
      fileName: `viral-short-${candidate.rank}-${fullProject.metadata.fileName}`,
      durationSec: directedEdl.outputDurationSec,
    },
    rawBaseVideoSegments: clippedSegments,
    baseVideoSegments: clippedSegments,
    voiceEditedPcm,
    editedPcm: mixedPcm,
    edl: {
      ...directedEdl,
      summary: `Viral 9:16 Short #${candidate.rank} (${candidate.viralityScore}/100): "${candidate.title}"`,
    },
  };
}

export function instantUpdateCaptionStyle(
  project: ProcessedProject,
  captionStyle: CaptionStyle
): ProcessedProject {
  return instantUpdateDirectorSettings(project, {
    captionStyle,
    captionsEnabled: captionStyle !== 'none',
  });
}

export function instantEditTranscriptWord(
  project: ProcessedProject,
  wordId: string,
  newText: string
): ProcessedProject {
  if (!project.transcript) return project;
  const trimmed = newText.trim();
  if (!trimmed) return project;

  const updatedWords = project.transcript.words.map((w) =>
    w.id === wordId ? { ...w, text: trimmed } : w
  );

  const updatedTranscript: TranscriptData = {
    ...project.transcript,
    words: updatedWords,
    fullText: updatedWords.map((w) => w.text).join(' '),
  };

  const updatedEdl = applyDirectorToEdl(
    {
      ...project.edl,
      segments: project.baseVideoSegments,
    },
    updatedTranscript,
    project.edl.directorSettings
  );

  return {
    ...project,
    transcript: updatedTranscript,
    edl: updatedEdl,
  };
}
