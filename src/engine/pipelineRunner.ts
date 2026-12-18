import type {
  AspectRatioOption,
  CaptionStyle,
  ChannelBranding,
  DirectorSettings,
  EditDecisionList,
  EditVibe,
  PipelineProgress,
  ReframeKeyframe,
  SpeechLanguageMode,
  SpeechSegment,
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
  channelBranding: ChannelBranding;
}

export interface ProcessedProject {
  files: File[];
  /** Primary file reference (first clip) */
  file: File;
  /** Object URLs for all merged video clips (indexed by clipIndex) */
  videoUrls: string[];
  /** Primary video URL */
  videoUrl: string;
  /** Metadata per clip */
  clipMetadatas: VideoMetadata[];
  /** Combined project metadata */
  metadata: VideoMetadata;
  /** Start offset (seconds) of each clip in the concatenated raw PCM buffer */
  clipOffsetsSec: number[];
  sampleRate: number;
  /** Original uncleaned concatenated source PCM */
  rawPcm: Float32Array;
  /** Full cleaned & denoised concatenated source PCM */
  cleanedPcm: Float32Array;
  /** Base silence-cut video segments (before intro/chapter injection) */
  baseVideoSegments: SpeechSegment[];
  /** Spliced voice-only edited PCM (with clean silence during intro & chapter cards) */
  voiceEditedPcm: Float32Array;
  /** Final mixed PCM (voice + auto-ducked music + SFX) */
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
 * Splits silence-cut segments cleanly across multi-clip boundaries so every segment
 * knows its exact `clipIndex` and clip-local `sourceStart` / `sourceEnd`.
 */
function buildPerClipVideoSegments(
  cleanedPcm: Float32Array,
  sampleRate: number,
  clipMetadatas: VideoMetadata[],
  clipOffsetsSec: number[],
  vibe: EditVibe,
  cutPacing?: DirectorSettings['cutPacing']
): { segments: SpeechSegment[]; silencesRemovedCount: number } {
  const allSegments: SpeechSegment[] = [];
  let totalSilences = 0;
  let outputCursor = 0;

  for (let c = 0; c < clipMetadatas.length; c++) {
    const clipMeta = clipMetadatas[c];
    const startSample = Math.floor(clipOffsetsSec[c] * sampleRate);
    const endSample = Math.min(
      cleanedPcm.length,
      Math.floor((clipOffsetsSec[c] + clipMeta.durationSec) * sampleRate)
    );
    const clipPcm = cleanedPcm.subarray(startSample, endSample);

    const { segments, silencesRemovedCount } = detectSpeechSegments(
      clipPcm,
      sampleRate,
      clipMeta.durationSec,
      vibe,
      cutPacing
    );
    totalSilences += silencesRemovedCount;

    for (const seg of segments) {
      const dur = Math.max(0.05, seg.sourceEnd - seg.sourceStart);
      allSegments.push({
        ...seg,
        id: `clip${c}-${seg.id}`,
        kind: 'video',
        clipIndex: c,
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
        ? `Inspecting ${files.length} videos to merge (5-min max total)...`
        : 'Inspecting video & checking 5-minute limit...',
  });

  const clipMetadatas: VideoMetadata[] = [];
  let totalDurationSec = 0;
  let totalFileSize = 0;

  for (const f of files) {
    const meta = await inspectVideoMetadata(f);
    clipMetadatas.push(meta);
    totalDurationSec += meta.durationSec;
    totalFileSize += meta.fileSize;
  }

  if (totalDurationSec > MAX_VIDEO_DURATION_SEC + 2) {
    const mins = Math.floor(totalDurationSec / 60);
    const secs = Math.round(totalDurationSec % 60);
    throw new VideoValidationError(
      `Combined duration of ${files.length} clips is ${mins}m ${secs}s. AutoCut supports up to 5 minutes total.`
    );
  }

  const primary = clipMetadatas[0];
  const combinedId = clipMetadatas.map((m) => m.id).join('__');
  const metadata: VideoMetadata = {
    id: combinedId,
    fileName:
      files.length > 1
        ? `${primary.fileName.replace(/\.[^.]+$/, '')}-merged-${files.length}clips.mp4`
        : primary.fileName,
    fileSize: totalFileSize,
    mimeType: primary.mimeType,
    durationSec: totalDurationSec,
    width: primary.width,
    height: primary.height,
    estimatedFps: primary.estimatedFps,
  };

  const videoUrls = files.map((f) => URL.createObjectURL(f));

  try {
    onProgress({
      stage: 'extracting_audio',
      percent: 18,
      message:
        files.length > 1
          ? `Extracting & merging audio from ${files.length} clips locally...`
          : 'Extracting audio track locally (0s upload)...',
    });

    const extractedClips = [];
    let targetSampleRate = 48000;
    let totalSamples = 0;

    for (let i = 0; i < files.length; i++) {
      const ext = await extractMonoAudioFromVideo(files[i]);
      if (i === 0) targetSampleRate = ext.sampleRate;
      extractedClips.push(ext);
      totalSamples += ext.monoPcm.length;
    }

    const rawMonoPcm = new Float32Array(totalSamples);
    const clipOffsetsSec: number[] = [];
    let sampleCursor = 0;
    for (let i = 0; i < extractedClips.length; i++) {
      clipOffsetsSec.push(sampleCursor / targetSampleRate);
      rawMonoPcm.set(extractedClips[i].monoPcm, sampleCursor);
      sampleCursor += extractedClips[i].monoPcm.length;
    }

    const workerResult = await runAudioWorker(
      rawMonoPcm,
      {
        sampleRate: targetSampleRate,
        vibe: options.vibe,
        aspectRatio: options.aspectRatio,
        sourceDurationSec: totalDurationSec,
      },
      onProgress
    );

    await opfsCache.writeFloat32Array(
      `${metadata.id}-cleaned.pcm`,
      workerResult.cleanedPcm
    );

    // Build per-clip silence-cut segments
    const { segments: baseVideoSegments, silencesRemovedCount } =
      buildPerClipVideoSegments(
        workerResult.cleanedPcm,
        targetSampleRate,
        clipMetadatas,
        clipOffsetsSec,
        options.vibe
      );

    // Transcription (skipped completely if user turned Captions OFF!)
    let transcript: TranscriptData | null = null;
    let transcriptionWarning: string | undefined;

    if (options.captionsEnabled) {
      const transcriptCacheKey = `${metadata.id}-transcript-${options.languageMode}.json`;
      transcript = await opfsCache.readJson<TranscriptData>(transcriptCacheKey);
      if (transcript && transcript.words.length === 0) {
        transcript = null;
      }

      if (!transcript) {
        try {
          onProgress({
            stage: 'loading_whisper',
            percent: 55,
            message: 'Preparing local Whisper speech model...',
          });
          const audio16k = resampleTo16kHz(
            workerResult.cleanedPcm,
            targetSampleRate
          );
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

    // Load or compute smart reframe track for primary clip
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
        'AI Director building channel intro, chapters, captions & auto-ducked audio...',
    });

    const videoDurationOnly = baseVideoSegments.reduce(
      (acc, s) => acc + (s.sourceEnd - s.sourceStart),
      0
    );
    const timeSavedSec = Math.max(
      0,
      Math.round((totalDurationSec - videoDurationOnly) * 10) / 10
    );

    const baseEdl: EditDecisionList = {
      ...workerResult.edl,
      segments: baseVideoSegments,
      audioStats: {
        ...workerResult.edl.audioStats,
        silencesRemovedCount,
        timeSavedSec,
      },
      reframeTrack,
    };

    const directedEdl = applyDirectorToEdl(
      baseEdl,
      transcript,
      {
        vibe: options.vibe,
        aspectRatio: options.aspectRatio,
        captionsEnabled: options.captionsEnabled,
        autoChaptersEnabled: options.autoChaptersEnabled,
        channelBranding: options.channelBranding,
      },
      clipOffsetsSec
    );

    const voiceEditedPcm = spliceEditedAudio(
      workerResult.cleanedPcm,
      targetSampleRate,
      directedEdl.segments,
      clipOffsetsSec
    );

    const mixedPcm = buildFinalMixedAudio(
      voiceEditedPcm,
      targetSampleRate,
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
      files,
      file: files[0],
      videoUrls,
      videoUrl: videoUrls[0],
      clipMetadatas,
      metadata,
      clipOffsetsSec,
      sampleRate: targetSampleRate,
      rawPcm: rawMonoPcm,
      cleanedPcm: workerResult.cleanedPcm,
      baseVideoSegments,
      voiceEditedPcm,
      editedPcm: mixedPcm,
      transcript,
      transcriptionWarning,
      edl: directedEdl,
      processingTimeMs: elapsedMs,
    };
  } catch (err) {
    videoUrls.forEach((u) => URL.revokeObjectURL(u));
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

  let baseVideoSegments = project.baseVideoSegments;
  let silencesRemovedCount = project.edl.audioStats.silencesRemovedCount;

  if (pacingChanged) {
    const cutResult = buildPerClipVideoSegments(
      project.cleanedPcm,
      project.sampleRate,
      project.clipMetadatas,
      project.clipOffsetsSec,
      nextSettings.vibe,
      nextSettings.cutPacing
    );
    baseVideoSegments = cutResult.segments;
    silencesRemovedCount = cutResult.silencesRemovedCount;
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
      timeSavedSec,
    },
    feedbackNote: feedbackText.trim() || 'Alternate take',
    changelog,
  };

  const directedEdl = applyDirectorToEdl(
    baseNextEdl,
    project.transcript,
    nextSettings,
    project.clipOffsetsSec
  );

  const voiceEditedPcm = spliceEditedAudio(
    project.cleanedPcm,
    project.sampleRate,
    directedEdl.segments,
    project.clipOffsetsSec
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
    baseVideoSegments,
    voiceEditedPcm,
    editedPcm: mixedPcm,
    edl: directedEdl,
  };
}

/**
 * Instant 1-click update to any DirectorSetting (captions ON/OFF, channel intro,
 * auto-chapters, music mood, color grade, motion graphics).
 */
export function instantUpdateDirectorSettings(
  project: ProcessedProject,
  patch: Partial<DirectorSettings>
): ProcessedProject {
  const nextSettings: DirectorSettings = {
    ...project.edl.directorSettings,
    ...patch,
  };

  const timelineChanged =
    patch.autoChaptersEnabled !== undefined ||
    patch.channelBranding !== undefined;

  const updatedEdl = applyDirectorToEdl(
    {
      ...project.edl,
      segments: project.baseVideoSegments,
    },
    project.transcript,
    nextSettings,
    project.clipOffsetsSec
  );

  const voiceEditedPcm = timelineChanged
    ? spliceEditedAudio(
        project.cleanedPcm,
        project.sampleRate,
        updatedEdl.segments,
        project.clipOffsetsSec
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
    voiceEditedPcm,
    editedPcm: mixedPcm,
    edl: updatedEdl,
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
    project.edl.directorSettings,
    project.clipOffsetsSec
  );

  return {
    ...project,
    transcript: updatedTranscript,
    edl: updatedEdl,
  };
}
