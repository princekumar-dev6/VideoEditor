import {
  applyCompressionAndNormalize,
  applyHighPassFilter,
  applyStudioVoiceEnhancement,
  detectSpeechSegments,
  runAudioAndEdlPipeline,
  spliceEditedAudio,
  type AudioProcessOptions,
} from './audioDsp';
import { denoiseWithNeuralRnnoise } from './rnnoiseDenoiser';

export interface AudioWorkerRequest {
  pcm: Float32Array;
  options: AudioProcessOptions;
}

export interface AudioWorkerProgress {
  type: 'progress';
  stage: 'cleaning_audio' | 'detecting_silences' | 'building_edl';
  percent: number;
  message: string;
}

export interface AudioWorkerSuccess {
  type: 'done';
  cleanedPcm: Float32Array;
  editedPcm: Float32Array;
  edl: ReturnType<typeof runAudioAndEdlPipeline>['edl'];
  usedNeuralRnnoise: boolean;
}

export interface AudioWorkerError {
  type: 'error';
  message: string;
}

self.onmessage = async (event: MessageEvent<AudioWorkerRequest>) => {
  try {
    const { pcm, options } = event.data;

    self.postMessage({
      type: 'progress',
      stage: 'cleaning_audio',
      percent: 24,
      message: 'Loading Neural RNNoise WASM denoiser...',
    } satisfies AudioWorkerProgress);

    let cleanedPcm: Float32Array;
    let editedPcm: Float32Array;
    let edl: ReturnType<typeof runAudioAndEdlPipeline>['edl'];
    let usedNeuralRnnoise = false;

    try {
      // 1. High-pass rumble strip (100Hz)
      const hp = applyHighPassFilter(pcm, options.sampleRate, 100);

      // 2. Neural RNNoise WASM speech denoising (crushes traffic, car horns & room noise)
      const neural = await denoiseWithNeuralRnnoise(
        hp,
        options.sampleRate,
        (part, totalParts) => {
          const pct = Math.min(46, Math.round(25 + (part / Math.max(1, totalParts)) * 21));
          self.postMessage({
            type: 'progress',
            stage: 'cleaning_audio',
            percent: pct,
            message:
              totalParts > 1
                ? `Neural RNNoise removing traffic & horns (Part ${part}/${totalParts})...`
                : 'Neural RNNoise removing traffic, horns & background noise...',
          } satisfies AudioWorkerProgress);
        }
      );

      // 3. Movie / Podcast Studio Voice Enhancement
      const voiceProfile = options.voiceProfile ?? 'studio-podcast';
      const enhanced = applyStudioVoiceEnhancement(
        neural.output,
        options.sampleRate,
        voiceProfile
      );

      // 4. Compression & -14 LUFS loudness normalization
      const targetLufs = options.targetLufs ?? -14;
      const norm = applyCompressionAndNormalize(enhanced, targetLufs);
      cleanedPcm = norm.output;

      // 5. Smart silence detection & EDL
      const { segments, silencesRemovedCount } = detectSpeechSegments(
        cleanedPcm,
        options.sampleRate,
        options.sourceDurationSec,
        options.vibe,
        options.cutPacing
      );

      editedPcm = spliceEditedAudio(cleanedPcm, options.sampleRate, segments);
      const outputDurationSec =
        segments.length > 0
          ? segments[segments.length - 1].outputEnd
          : options.sourceDurationSec;
      const timeSavedSec = Math.max(
        0,
        Math.round((options.sourceDurationSec - outputDurationSec) * 10) / 10
      );

      // Build base EDL via pipeline defaults
      edl = {
        ...runAudioAndEdlPipeline(new Float32Array(0), options).edl,
        sourceDurationSec: options.sourceDurationSec,
        outputDurationSec,
        segments,
        audioStats: {
          noiseFloorDb: neural.noiseFloorDb,
          noiseReductionDb: neural.noiseReductionDb,
          originalLufs: norm.originalLufs,
          targetLufs,
          gainAppliedDb: norm.gainAppliedDb,
          silencesRemovedCount,
          timeSavedSec,
          peakAmplitude: norm.peakAmplitude,
        },
        summary: `Neural RNNoise (-${neural.noiseReductionDb} dB), Studio Voice (${voiceProfile}), -14 LUFS.`,
      };
      usedNeuralRnnoise = true;
    } catch {
      // Fallback to STFT spectral denoiser if WASM fails to initialize
      const fallback = runAudioAndEdlPipeline(pcm, {
        ...options,
        onChunkProgress: (done, total) => {
          const pct = Math.min(48, Math.round(24 + (done / Math.max(1, total)) * 24));
          self.postMessage({
            type: 'progress',
            stage: 'cleaning_audio',
            percent: pct,
            message:
              total > 1
                ? `Denoising traffic/horns & applying Studio Voice (Part ${done}/${total})...`
                : 'Denoising traffic/horns & applying Movie/Podcast Studio Voice...',
          } satisfies AudioWorkerProgress);
        },
      });
      cleanedPcm = fallback.cleanedPcm;
      editedPcm = fallback.editedPcm;
      edl = fallback.edl;
    }

    self.postMessage({
      type: 'progress',
      stage: 'building_edl',
      percent: 50,
      message: 'Audio enhanced with Neural RNNoise & Studio Voice!',
    } satisfies AudioWorkerProgress);

    self.postMessage(
      {
        type: 'done',
        cleanedPcm,
        editedPcm,
        edl,
        usedNeuralRnnoise,
      } satisfies AudioWorkerSuccess,
      [cleanedPcm.buffer, editedPcm.buffer]
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Audio processing failed.',
    } satisfies AudioWorkerError);
  }
};
