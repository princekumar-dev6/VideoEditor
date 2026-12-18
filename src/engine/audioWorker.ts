import { runAudioAndEdlPipeline, type AudioProcessOptions } from './audioDsp';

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
}

export interface AudioWorkerError {
  type: 'error';
  message: string;
}

self.onmessage = (event: MessageEvent<AudioWorkerRequest>) => {
  try {
    const { pcm, options } = event.data;

    self.postMessage({
      type: 'progress',
      stage: 'cleaning_audio',
      percent: 45,
      message: 'Removing background noise & normalizing voice to -14 LUFS...',
    } satisfies AudioWorkerProgress);

    const result = runAudioAndEdlPipeline(pcm, {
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

    self.postMessage({
      type: 'progress',
      stage: 'building_edl',
      percent: 90,
      message: 'Finalizing smart cuts & instant preview timeline...',
    } satisfies AudioWorkerProgress);

    self.postMessage(
      {
        type: 'done',
        cleanedPcm: result.cleanedPcm,
        editedPcm: result.editedPcm,
        edl: result.edl,
      } satisfies AudioWorkerSuccess,
      [result.cleanedPcm.buffer, result.editedPcm.buffer]
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Audio processing failed.',
    } satisfies AudioWorkerError);
  }
};
