/**
 * Fast browser-native audio extraction using Web Audio API.
 * Decodes the video file's audio track into mono Float32 PCM at 48 kHz (or native rate).
 */
export interface ExtractedAudio {
  monoPcm: Float32Array;
  sampleRate: number;
  durationSec: number;
}

export async function extractMonoAudioFromVideo(
  file: File
): Promise<ExtractedAudio> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  const ctx = new AudioCtx({ sampleRate: 48000 });
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const numChannels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;
    const mono = new Float32Array(length);

    if (numChannels === 1) {
      mono.set(audioBuffer.getChannelData(0));
    } else {
      for (let ch = 0; ch < numChannels; ch++) {
        const channelData = audioBuffer.getChannelData(ch);
        for (let i = 0; i < length; i++) {
          mono[i] += channelData[i] / numChannels;
        }
      }
    }

    return {
      monoPcm: mono,
      sampleRate: audioBuffer.sampleRate,
      durationSec: audioBuffer.duration,
    };
  } finally {
    await ctx.close();
  }
}

/**
 * Helper to create a Web Audio AudioBuffer from a mono Float32Array for instant preview playback.
 */
export function createAudioBufferFromPcm(
  ctx: AudioContext,
  pcm: Float32Array,
  sampleRate: number
): AudioBuffer {
  const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
  buffer.copyToChannel(new Float32Array(pcm), 0);
  return buffer;
}
