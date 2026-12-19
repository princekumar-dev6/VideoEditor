import { describe, it, expect } from 'vitest';
import {
  applyHighPassFilter,
  applyNoiseSuppression,
  applyCompressionAndNormalize,
  runAudioAndEdlPipeline,
} from '../audioDsp';
import {
  computeOutputDimensions,
  formatTime,
  mapOutputTimeToSource,
} from '../edlUtils';
import { encodeMonoPcmToWavBlob } from '../wavEncoder';
import { buildExportFramePlan } from '../mp4Exporter';
import { createDefaultDirectorSettings } from '../aiDirector';
import type { EditDecisionList } from '../../types/edl';

function generateTone(
  sampleRate: number,
  durationSec: number,
  freqHz: number,
  amplitude: number
): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude;
  }
  return out;
}

describe('Audio DSP & Silence Cutting Pipeline', () => {
  const sampleRate = 16000;

  it('high-pass filter significantly attenuates 25Hz rumble while preserving 440Hz speech', () => {
    const rumble = generateTone(sampleRate, 1.0, 25, 0.5);
    const voice = generateTone(sampleRate, 1.0, 440, 0.5);

    const filteredRumble = applyHighPassFilter(rumble, sampleRate, 80);
    const filteredVoice = applyHighPassFilter(voice, sampleRate, 80);

    const rms = (arr: Float32Array) => {
      let sum = 0;
      for (let i = 400; i < arr.length; i++) sum += arr[i] * arr[i];
      return Math.sqrt(sum / (arr.length - 400));
    };

    expect(rms(filteredRumble)).toBeLessThan(rms(rumble) * 0.25);
    expect(rms(filteredVoice)).toBeGreaterThan(rms(voice) * 0.9);
  });

  it('noise suppression attenuates low-level background hiss while preserving loud speech', () => {
    const totalSamples = sampleRate * 2;
    const pcm = new Float32Array(totalSamples);
    // First second: quiet background hiss (amplitude 0.004)
    for (let i = 0; i < sampleRate; i++) {
      pcm[i] = ((i % 17) / 17 - 0.5) * 0.008;
    }
    // Second second: clear speech tone (amplitude 0.25)
    for (let i = sampleRate; i < totalSamples; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 300 * i) / sampleRate) * 0.25;
    }

    const { output, noiseReductionDb } = applyNoiseSuppression(pcm, sampleRate);
    expect(noiseReductionDb).toBeGreaterThanOrEqual(4);

    // Check quiet region got quieter
    let rawQuietSq = 0;
    let cleanQuietSq = 0;
    for (let i = 4000; i < 12000; i++) {
      rawQuietSq += pcm[i] * pcm[i];
      cleanQuietSq += output[i] * output[i];
    }
    expect(cleanQuietSq).toBeLessThan(rawQuietSq * 0.5);
  });

  it('normalizes quiet speech toward -14 LUFS without exceeding -1 dBFS ceiling', () => {
    const quietVoice = generateTone(sampleRate, 1.0, 350, 0.03);
    const { output, gainAppliedDb, peakAmplitude } =
      applyCompressionAndNormalize(quietVoice, -14);

    expect(gainAppliedDb).toBeGreaterThan(5);
    expect(peakAmplitude).toBeLessThanOrEqual(0.892);
    expect(output.length).toBe(quietVoice.length);
  });

  it('detects and cuts a 2-second silence gap between two speech blocks', () => {
    // 1.5s speech + 2.0s silence + 1.5s speech = 5.0s raw
    const totalSec = 5.0;
    const pcm = new Float32Array(sampleRate * totalSec);

    for (let i = 0; i < sampleRate * 1.5; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 320 * i) / sampleRate) * 0.2;
    }
    // 1.5s..3.5s stays 0 (silence)
    for (let i = sampleRate * 3.5; i < sampleRate * 5.0; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 380 * i) / sampleRate) * 0.2;
    }

    const { edl, editedPcm } = runAudioAndEdlPipeline(pcm, {
      sampleRate,
      vibe: 'energetic',
      aspectRatio: '9:16',
      sourceDurationSec: totalSec,
    });

    expect(edl.segments.length).toBe(2);
    expect(edl.audioStats.silencesRemovedCount).toBeGreaterThanOrEqual(1);
    expect(edl.outputDurationSec).toBeLessThan(4.0);
    expect(editedPcm.length).toBeGreaterThan(sampleRate * 2.5);
    expect(editedPcm.length).toBeLessThan(sampleRate * 4.2);

    // Verify EDL mapping crosses cleanly into segment 2
    const mapped = mapOutputTimeToSource(edl, edl.segments[1].outputStart + 0.1);
    expect(mapped?.segmentIndex).toBe(1);
    expect(mapped?.sourceTime).toBeGreaterThan(3.0);
  });
});

describe('EDL Utilities', () => {
  it('computes even H.264-compatible output dimensions', () => {
    expect(computeOutputDimensions(1920, 1080, '9:16')).toEqual({
      width: 1080,
      height: 1920,
    });
    expect(computeOutputDimensions(1921, 1080, 'original')).toEqual({
      width: 1920,
      height: 1080,
    });
    const scaled = computeOutputDimensions(3840, 2160, 'original', 1080);
    expect(scaled).toEqual({ width: 1920, height: 1080 });
    expect(scaled.width % 2).toBe(0);
    expect(scaled.height % 2).toBe(0);
  });

  it('formats timestamps cleanly', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(300)).toBe('5:00');
  });

  it('encodes mono Float32 PCM to a valid 16-bit PCM WAV blob', async () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
    const blob = encodeMonoPcmToWavBlob(pcm, 48000);
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + pcm.length * 2);

    const buf = await blob.arrayBuffer();
    const view = new DataView(buf);
    const str = (offset: number, len: number) =>
      String.fromCharCode(...new Uint8Array(buf, offset, len));

    expect(str(0, 4)).toBe('RIFF');
    expect(str(8, 4)).toBe('WAVE');
    expect(str(12, 4)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(48000); // Sample rate
    expect(view.getUint16(34, true)).toBe(16); // Bits per sample
    expect(str(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(pcm.length * 2);
  });

  it('plans sequential monotonic decoder runs across intro, chapters, silence cuts, and reordered parts', () => {
    const baseEdl: EditDecisionList = {
      version: 1,
      createdAt: Date.now(),
      vibe: 'auto',
      aspectRatio: '16:9',
      captionStyle: 'bold-pop',
      directorSettings: createDefaultDirectorSettings('auto', '16:9'),
      sourceDurationSec: 20,
      outputDurationSec: 6,
      segments: [
        { id: 'intro', kind: 'intro', clipIndex: 0, sourceStart: 0, sourceEnd: 0, outputStart: 0, outputEnd: 1, energy: 0 },
        { id: 'v1', kind: 'video', clipIndex: 0, sourceStart: 0, sourceEnd: 2, outputStart: 1, outputEnd: 3, energy: 0.2 },
        { id: 'ch', kind: 'chapter', clipIndex: 0, sourceStart: 5, sourceEnd: 5, outputStart: 3, outputEnd: 4, energy: 0 },
        { id: 'v2', kind: 'video', clipIndex: 0, sourceStart: 5, sourceEnd: 7, outputStart: 4, outputEnd: 6, energy: 0.2 },
      ],
      captions: [],
      zoomCues: [],
      motionGraphics: [],
      transitions: [],
      sfxCues: [],
      reframeTrack: [],
      brollCues: [],
      transcriptWordCount: 0,
      summary: 'test',
      audioStats: {
        noiseFloorDb: -50,
        noiseReductionDb: 12,
        originalLufs: -18,
        targetLufs: -14,
        gainAppliedDb: 4,
        silencesRemovedCount: 1,
        timeSavedSec: 3,
        peakAmplitude: 0.85,
      },
    };

    const plan = buildExportFramePlan(baseEdl, 10);
    // Intro + chapter + two silence-separated video segments of clip 0 should share ONE single sequential run!
    expect(plan.runsByClip.get(0)?.length).toBe(1);
    const ts = plan.runsByClip.get(0)![0].timestamps;
    expect(ts.length).toBe(40); // 2s + 2s at 10fps
    for (let i = 1; i < ts.length; i++) {
      expect(ts[i]).toBeGreaterThanOrEqual(ts[i - 1]);
    }

    // Reordered parts (10..12s placed BEFORE 0..2s) should split cleanly into 2 monotonic runs
    const reorderedEdl: EditDecisionList = {
      ...baseEdl,
      outputDurationSec: 4,
      segments: [
        { id: 'r1', kind: 'video', clipIndex: 0, sourceStart: 10, sourceEnd: 12, outputStart: 0, outputEnd: 2, energy: 0.2 },
        { id: 'r2', kind: 'video', clipIndex: 0, sourceStart: 0, sourceEnd: 2, outputStart: 2, outputEnd: 4, energy: 0.2 },
      ],
    };
    const reorderedPlan = buildExportFramePlan(reorderedEdl, 10);
    expect(reorderedPlan.runsByClip.get(0)?.length).toBe(2);
    expect(reorderedPlan.runsByClip.get(0)![0].timestamps[0]).toBeCloseTo(10, 1);
    expect(reorderedPlan.runsByClip.get(0)![1].timestamps[0]).toBeCloseTo(0, 1);
  });
});
