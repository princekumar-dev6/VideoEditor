import type {
  AspectRatioOption,
  CaptionStyle,
  DirectorSettings,
  EditDecisionList,
  EditVibe,
  PipelineProgress,
  ReframeKeyframe,
  SpeechLanguageMode,
  TranscriptData,
  VideoMetadata,
} from '../types/edl';
import { extractMonoAudioFromVideo } from './audioExtractor';
import { detectSpeechSegments, spliceEditedAudio } from './audioDsp';
import { applyDirectorToEdl } from './aiDirector';
import { mixVoiceWithAudioLibrary } from './audioLibrary';
import { interpretUserFeedback } from './feedbackEngine';
import { opfsCache } from './opfsCache';
import { resampleTo16kHz } from './resample';
import { analyzeVideoReframeTrack } from './smartReframe';
import { inspectVideoMetadata } from './videoValidator';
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

export interface ProcessedProject {
  file: File;
  videoUrl: string;
  metadata: VideoMetadata;
  sampleRate: number;
  /** Original uncleaned source PCM (for Before/After noise cancellation comparison) */
  rawPcm: Float32Array;
  /** Full cleaned & denoised source PCM (uncut) */
  cleanedPcm: Float32Array;
  /** Spliced voice-only edited PCM (used as clean base for fast music/SFX re-mixing) */
  voiceEditedPcm: Float32Array;
  /** Final mixed PCM (voice + auto-ducked music + SFX) used by PreviewPlayer & MP4 Exporter */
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

export async function processRawVideo(
  file: File,
  vibe: EditVibe,
  aspectRatio: AspectRatioOption,
  languageMode: SpeechLanguageMode,
  onProgress: (progress: PipelineProgress) => void
): Promise<ProcessedProject> {
  const startMs = performance.now();

  onProgress({
    stage: 'validating',
    percent: 6,
    message: 'Inspecting video & checking 5-minute limit...',
  });

  const metadata = await inspectVideoMetadata(file);
  const videoUrl = URL.createObjectURL(file);

  try {
    onProgress({
      stage: 'extracting_audio',
      percent: 18,
      message: 'Extracting audio track locally (0s upload)...',
    });

    const extracted = await extractMonoAudioFromVideo(file);

    const workerResult = await runAudioWorker(
      extracted.monoPcm,
      {
        sampleRate: extracted.sampleRate,
        vibe,
        aspectRatio,
        sourceDurationSec: metadata.durationSec,
      },
      onProgress
    );

    await opfsCache.writeFloat32Array(
      `${metadata.id}-cleaned.pcm`,
      workerResult.cleanedPcm
    );

    const transcriptCacheKey = `${metadata.id}-transcript-${languageMode}.json`;
    let transcript = await opfsCache.readJson<TranscriptData>(transcriptCacheKey);
    // Never reuse an empty cached transcript from an earlier failed run
    if (transcript && transcript.words.length === 0) {
      transcript = null;
    }
    let transcriptionWarning: string | undefined;

    if (!transcript) {
      try {
        onProgress({
          stage: 'loading_whisper',
          percent: 55,
          message: 'Preparing local Whisper speech model...',
        });
        const audio16k = resampleTo16kHz(
          workerResult.cleanedPcm,
          extracted.sampleRate
        );
        transcript = await runWhisperWorker(audio16k, languageMode, onProgress);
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
        message: 'Loaded cached word-level transcript from OPFS!',
      });
    }

    // Load or compute smart face/subject reframe track (cached in OPFS)
    let reframeTrack = await opfsCache.readJson<ReframeKeyframe[]>(
      `${metadata.id}-reframe.json`
    );
    if (!reframeTrack) {
      try {
        reframeTrack = await analyzeVideoReframeTrack(
          videoUrl,
          metadata.durationSec
        );
        await opfsCache.writeJson(`${metadata.id}-reframe.json`, reframeTrack);
      } catch {
        reframeTrack = [];
      }
    }

    onProgress({
      stage: 'directing',
      percent: 90,
      message: 'AI Director placing captions, motion graphics, FX & auto-ducked music...',
    });

    const directedEdl: EditDecisionList = {
      ...applyDirectorToEdl(workerResult.edl, transcript),
      reframeTrack,
    };
    const voiceEditedPcm = workerResult.editedPcm;
    const mixedPcm = buildFinalMixedAudio(
      voiceEditedPcm,
      extracted.sampleRate,
      directedEdl
    );

    await opfsCache.writeJson(`${metadata.id}-edl-v1.json`, directedEdl);

    const elapsedMs = Math.round(performance.now() - startMs);

    onProgress({
      stage: 'ready',
      percent: 100,
      message: 'Ready to preview!',
      elapsedMs,
    });

    return {
      file,
      videoUrl,
      metadata,
      sampleRate: extracted.sampleRate,
      rawPcm: extracted.monoPcm,
      cleanedPcm: workerResult.cleanedPcm,
      voiceEditedPcm,
      editedPcm: mixedPcm,
      transcript,
      transcriptionWarning,
      edl: directedEdl,
      processingTimeMs: elapsedMs,
    };
  } catch (err) {
    URL.revokeObjectURL(videoUrl);
    throw err;
  }
}

/**
 * Diff-aware regeneration driven by natural-language user feedback (or 1-click alternate take).
 * Reuses OPFS-cached audio & transcript and re-mixes music/SFX in < 50ms.
 */
export function regenerateProjectWithFeedback(
  project: ProcessedProject,
  feedbackText: string,
  nextVersion: number
): ProcessedProject {
  const currentSettings = project.edl.directorSettings;
  const interpreted = interpretUserFeedback(currentSettings, feedbackText);
  const { nextSettings, changelog } = interpreted;

  const pacingChanged = nextSettings.cutPacing !== currentSettings.cutPacing;

  let segments = project.edl.segments;
  let silencesRemovedCount = project.edl.audioStats.silencesRemovedCount;
  let voiceEditedPcm = project.voiceEditedPcm;

  if (pacingChanged) {
    const cutResult = detectSpeechSegments(
      project.cleanedPcm,
      project.sampleRate,
      project.metadata.durationSec,
      nextSettings.vibe,
      nextSettings.cutPacing
    );
    segments = cutResult.segments;
    silencesRemovedCount = cutResult.silencesRemovedCount;
    voiceEditedPcm = spliceEditedAudio(
      project.cleanedPcm,
      project.sampleRate,
      segments
    );
  }

  const outputDurationSec =
    segments.length > 0
      ? segments[segments.length - 1].outputEnd
      : project.metadata.durationSec;

  const timeSavedSec = Math.max(
    0,
    Math.round((project.metadata.durationSec - outputDurationSec) * 10) / 10
  );

  const baseNextEdl: EditDecisionList = {
    ...project.edl,
    version: nextVersion,
    createdAt: Date.now(),
    vibe: nextSettings.vibe,
    aspectRatio: nextSettings.aspectRatio,
    captionStyle: nextSettings.captionStyle,
    directorSettings: nextSettings,
    outputDurationSec,
    segments,
    audioStats: {
      ...project.edl.audioStats,
      silencesRemovedCount,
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

  const mixedPcm = buildFinalMixedAudio(
    voiceEditedPcm,
    project.sampleRate,
    directedEdl
  );

  void opfsCache.writeJson(
    `${project.metadata.id}-edl-v${nextVersion}.json`,
    directedEdl
  );

  return {
    ...project,
    voiceEditedPcm,
    editedPcm: mixedPcm,
    edl: directedEdl,
  };
}

/**
 * Instant 1-click update to any visual or audio library DirectorSetting
 * (caption style, music mood, color grade, motion graphics toggle).
 */
export function instantUpdateDirectorSettings(
  project: ProcessedProject,
  patch: Partial<DirectorSettings>
): ProcessedProject {
  const nextSettings: DirectorSettings = {
    ...project.edl.directorSettings,
    ...patch,
  };

  const updatedEdl = applyDirectorToEdl(
    project.edl,
    project.transcript,
    nextSettings
  );

  const audioChanged =
    patch.musicMood !== undefined ||
    patch.musicVolume !== undefined ||
    patch.sfxEnabled !== undefined ||
    patch.motionGraphicsEnabled !== undefined ||
    patch.transitionsEnabled !== undefined;

  const mixedPcm = audioChanged
    ? buildFinalMixedAudio(
        project.voiceEditedPcm,
        project.sampleRate,
        updatedEdl
      )
    : project.editedPcm;

  return {
    ...project,
    editedPcm: mixedPcm,
    edl: updatedEdl,
  };
}

export function instantUpdateCaptionStyle(
  project: ProcessedProject,
  captionStyle: CaptionStyle
): ProcessedProject {
  return instantUpdateDirectorSettings(project, { captionStyle });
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
    project.edl,
    updatedTranscript,
    project.edl.directorSettings
  );

  return {
    ...project,
    transcript: updatedTranscript,
    edl: updatedEdl,
  };
}
