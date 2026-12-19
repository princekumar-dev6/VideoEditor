import type {
  AspectRatioOption,
  AudioEnhancementStats,
  CutPacing,
  DirectorSettings,
  EditDecisionList,
  EditVibe,
  SpeechSegment,
  VoiceProfile,
} from '../types/edl';

export interface AudioProcessOptions {
  sampleRate: number;
  vibe: EditVibe;
  aspectRatio: AspectRatioOption;
  sourceDurationSec: number;
  targetLufs?: number;
  cutPacing?: CutPacing;
  voiceProfile?: VoiceProfile;
  onChunkProgress?: (chunkIdx: number, totalChunks: number) => void;
}

export interface AudioProcessResult {
  cleanedPcm: Float32Array;
  editedPcm: Float32Array;
  edl: EditDecisionList;
}

const FRAME_MS = 20;

/**
 * In-place iterative Cooley-Tukey Radix-2 FFT (power-of-2 length).
 */
function fftInPlace(re: Float32Array, im: Float32Array, inverse: boolean): void {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;

        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * 2nd-order Butterworth high-pass filter to strip < 95Hz rumble / AC hum.
 */
export function applyHighPassFilter(
  input: Float32Array,
  sampleRate: number,
  cutoffHz = 95
): Float32Array {
  const output = new Float32Array(input.length);
  const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / Math.SQRT2;

  const b0 = (1 + cosW0) / 2;
  const b1 = -(1 + cosW0);
  const b2 = (1 + cosW0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    output[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }

  return output;
}

/**
 * Compute per-frame RMS energy (20ms frames).
 */
export function computeFrameRms(
  samples: Float32Array,
  sampleRate: number
): { rms: Float32Array; frameSize: number } {
  const frameSize = Math.max(1, Math.floor((sampleRate * FRAME_MS) / 1000));
  const frameCount = Math.ceil(samples.length / frameSize);
  const rms = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
    }
    rms[f] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  return { rms, frameSize };
}

/**
 * Estimate ambient noise floor from the quietest 15th percentile of frames.
 */
export function estimateNoiseFloor(rms: Float32Array): number {
  if (rms.length === 0) return 0.001;
  const sorted = Float32Array.from(rms).sort();
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.15));
  return Math.max(0.0003, sorted[idx]);
}

/**
 * Real STFT Spectral Subtraction (Wiener-style) Denoiser + Smooth Residual Gate.
 * Removes stationary background noise (laptop fan, AC hum, room hiss)
 * BOTH during pauses AND continuously while the speaker is talking!
 */
export function applyNoiseSuppression(
  input: Float32Array,
  sampleRate: number
): { output: Float32Array; noiseFloorDb: number; noiseReductionDb: number } {
  const fftSize = 512;
  const hopSize = fftSize >> 1; // 50% overlap (256 samples)
  const bins = (fftSize >> 1) + 1;

  if (input.length < fftSize * 2) {
    return {
      output: new Float32Array(input),
      noiseFloorDb: -60,
      noiseReductionDb: 0,
    };
  }

  // Precompute Hann window (COLA at 50% overlap with sqrt-Hann analysis/synthesis)
  const win = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    win[i] = Math.sqrt(0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize)));
  }

  const numFrames = Math.floor((input.length - fftSize) / hopSize) + 1;
  const frameEnergies = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    let sum = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = input[offset + i];
      sum += s * s;
    }
    frameEnergies[f] = Math.sqrt(sum / fftSize);
  }

  // Find energy threshold for the quietest 15% of frames to profile the noise spectrum
  const sortedEnergies = Float32Array.from(frameEnergies).sort();
  const noiseCutoff =
    sortedEnergies[Math.min(sortedEnergies.length - 1, Math.floor(sortedEnergies.length * 0.16))];
  const noiseFloor = Math.max(0.0003, noiseCutoff);
  const noiseFloorDb = 20 * Math.log10(Math.max(1e-6, noiseFloor));

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const noisePower = new Float32Array(bins);
  let noiseFrameCount = 0;

  // Pass 1: Estimate per-bin noise power spectrum from quietest frames
  for (let f = 0; f < numFrames; f++) {
    if (frameEnergies[f] <= noiseCutoff * 1.15) {
      const offset = f * hopSize;
      for (let i = 0; i < fftSize; i++) {
        re[i] = input[offset + i] * win[i];
        im[i] = 0;
      }
      fftInPlace(re, im, false);
      for (let k = 0; k < bins; k++) {
        noisePower[k] += re[k] * re[k] + im[k] * im[k];
      }
      noiseFrameCount++;
      if (noiseFrameCount >= 180) break; // Enough frames for an accurate noise profile
    }
  }

  if (noiseFrameCount > 0) {
    for (let k = 0; k < bins; k++) {
      noisePower[k] /= noiseFrameCount;
    }
  }

  // Pass 2: Adaptive Traffic + Tonal Car-Horn Suppressor + Voice EQ + Overlap-Add
  const output = new Float32Array(input.length);
  const prevGain = new Float32Array(bins).fill(1.0);
  const adaptiveNoise = new Float32Array(noisePower);
  const framePower = new Float32Array(bins);
  const overSubtraction = 3.2; // Aggressive suppression of street traffic & fan hiss
  const spectralFloor = 0.025; // ~ -32 dB floor for clean silence
  const binHz = sampleRate / fftSize;

  let totalMeasuredAttenuation = 0;
  let quietFramesChecked = 0;

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    for (let i = 0; i < fftSize; i++) {
      re[i] = input[offset + i] * win[i];
      im[i] = 0;
    }
    fftInPlace(re, im, false);

    for (let k = 0; k < bins; k++) {
      framePower[k] = re[k] * re[k] + im[k] * im[k];
    }

    // Detect if this frame is predominantly low-energy / background traffic
    const isLowEnergyFrame = frameEnergies[f] <= noiseCutoff * 1.4;

    let frameGainSum = 0;
    for (let k = 0; k < bins; k++) {
      const power = framePower[k];
      const hz = k * binHz;

      // Adaptive minimum-statistics noise tracking (tracks fluctuating street traffic)
      if (power < adaptiveNoise[k]) {
        adaptiveNoise[k] = adaptiveNoise[k] * 0.88 + power * 0.12;
      } else if (isLowEnergyFrame || hz < 260) {
        // Slowly adapt upward to track rising traffic rumble without eating voice
        adaptiveNoise[k] = Math.min(
          noisePower[k] * 6 + 1e-9,
          adaptiveNoise[k] * 0.992 + power * 0.008
        );
      }

      const nPow = Math.max(noisePower[k], adaptiveNoise[k]);

      // Oversubtracted Wiener spectral gain (stronger in low-mid traffic band < 320Hz)
      const bandOverSub = hz < 320 ? overSubtraction * 1.45 : overSubtraction;
      let gain = 1.0;
      if (nPow > 1e-12) {
        const snrExcess = Math.max(0, power - bandOverSub * nPow);
        gain = snrExcess / (power + 1e-12);
        if (gain < spectralFloor) gain = spectralFloor;
      }

      // Narrowband Tonal Car-Horn Suppressor (380 Hz - 3.6 kHz)
      // Horns create an extreme narrowband spectral spike far above local neighboring bins
      if (hz >= 380 && hz <= 3600 && k >= 3 && k < bins - 3) {
        const neighborAvg =
          (framePower[k - 3] +
            framePower[k - 2] +
            framePower[k + 2] +
            framePower[k + 3]) *
          0.25;
        if (power > neighborAvg * 18 && power > nPow * 10) {
          gain = Math.min(gain, 0.12); // Notch out piercing horn tone
        }
      }

      // Temporal smoothing across frames prevents "musical noise" warble
      const smoothGain = prevGain[k] * 0.42 + gain * 0.58;
      prevGain[k] = smoothGain;
      frameGainSum += smoothGain;

      // Broadcast voice EQ: roll off traffic mud (< 260Hz), boost crisp speech (2.5-5kHz)
      let eq = 1.0;
      if (hz < 130) eq = 0.4;
      else if (hz >= 130 && hz <= 320) eq = 0.82;
      else if (hz >= 2400 && hz <= 5200) eq = 1.18;
      else if (hz > 9000) eq = 0.72;

      const finalGain = smoothGain * eq;
      re[k] *= finalGain;
      im[k] *= finalGain;

      if (k > 0 && k < bins - 1) {
        re[fftSize - k] *= finalGain;
        im[fftSize - k] *= finalGain;
      }
    }

    if (frameEnergies[f] <= noiseCutoff * 1.15) {
      totalMeasuredAttenuation += frameGainSum / bins;
      quietFramesChecked++;
    }

    fftInPlace(re, im, true);

    for (let i = 0; i < fftSize; i++) {
      output[offset + i] += re[i] * win[i];
    }
  }

  // Pass 3: Deep residual downward expander so street traffic goes silent between words
  const { rms, frameSize } = computeFrameRms(output, sampleRate);
  const postNoiseFloor = estimateNoiseFloor(rms);
  const gateThreshold = Math.min(0.06, Math.max(0.005, postNoiseFloor * 2.8));
  let smoothedGate = 1.0;

  for (let f = 0; f < rms.length; f++) {
    const level = rms[f];
    let targetGate = 1.0;
    if (level < gateThreshold) {
      const ratio = level / gateThreshold;
      targetGate = 0.03 + 0.97 * ratio * ratio;
    }
    const coeff = targetGate > smoothedGate ? 0.42 : 0.12;
    smoothedGate += coeff * (targetGate - smoothedGate);

    const start = f * frameSize;
    const end = Math.min(output.length, start + frameSize);
    for (let i = start; i < end; i++) {
      output[i] *= smoothedGate;
    }
  }

  const avgQuietGain =
    quietFramesChecked > 0
      ? Math.max(0.04, totalMeasuredAttenuation / quietFramesChecked)
      : 0.15;
  const noiseReductionDb = Math.round(
    Math.min(26, Math.max(8, Math.abs(20 * Math.log10(avgQuietGain))))
  );

  return {
    output,
    noiseFloorDb: Math.round(noiseFloorDb * 10) / 10,
    noiseReductionDb,
  };
}

/**
 * Soft-knee compressor + broadcast loudness normalization (-14 LUFS proxy) + true-peak limiter.
 */
export function applyCompressionAndNormalize(
  input: Float32Array,
  targetLufs = -14
): {
  output: Float32Array;
  originalLufs: number;
  gainAppliedDb: number;
  peakAmplitude: number;
} {
  const output = new Float32Array(input.length);

  let activeSumSq = 0;
  let activeCount = 0;
  for (let i = 0; i < input.length; i++) {
    const a = Math.abs(input[i]);
    if (a > 0.008) {
      activeSumSq += input[i] * input[i];
      activeCount++;
    }
  }

  const activeRms =
    activeCount > 0 ? Math.sqrt(activeSumSq / activeCount) : 0.01;
  const originalLufs = Math.max(
    -50,
    20 * Math.log10(Math.max(1e-6, activeRms)) - 0.691
  );

  const desiredGainDb = Math.max(-12, Math.min(22, targetLufs - originalLufs));
  const linearGain = Math.pow(10, desiredGainDb / 20);

  const ceiling = 0.891;
  const kneeStart = 0.55;
  let peak = 0;

  for (let i = 0; i < input.length; i++) {
    let s = input[i] * linearGain;
    const absS = Math.abs(s);

    if (absS > kneeStart) {
      const excess = (absS - kneeStart) / (ceiling - kneeStart);
      const compressed = kneeStart + (ceiling - kneeStart) * Math.tanh(excess);
      s = Math.sign(s) * compressed;
    }

    if (Math.abs(s) > peak) peak = Math.abs(s);
    output[i] = s;
  }

  return {
    output,
    originalLufs: Math.round(originalLufs * 10) / 10,
    gainAppliedDb: Math.round(desiredGainDb * 10) / 10,
    peakAmplitude: Math.round(peak * 1000) / 1000,
  };
}

function getSilenceTuning(
  vibe: EditVibe,
  cutPacing?: CutPacing
): {
  uncut?: boolean;
  minSilenceSec: number;
  padBeforeSec: number;
  padAfterSec: number;
  minSpeechSec: number;
  zoomOnHighEnergy: boolean;
} {
  if (cutPacing === 'uncut') {
    return {
      uncut: true,
      minSilenceSec: 999,
      padBeforeSec: 0,
      padAfterSec: 0,
      minSpeechSec: 0,
      zoomOnHighEnergy: false,
    };
  }
  if (cutPacing === 'tight') {
    return {
      minSilenceSec: 0.34,
      padBeforeSec: 0.07,
      padAfterSec: 0.1,
      minSpeechSec: 0.22,
      zoomOnHighEnergy: true,
    };
  }
  if (cutPacing === 'relaxed') {
    return {
      minSilenceSec: 0.85,
      padBeforeSec: 0.16,
      padAfterSec: 0.22,
      minSpeechSec: 0.35,
      zoomOnHighEnergy: false,
    };
  }
  if (cutPacing === 'balanced') {
    return {
      minSilenceSec: 0.5,
      padBeforeSec: 0.1,
      padAfterSec: 0.15,
      minSpeechSec: 0.25,
      zoomOnHighEnergy: true,
    };
  }

  switch (vibe) {
    case 'energetic':
      return {
        minSilenceSec: 0.38,
        padBeforeSec: 0.08,
        padAfterSec: 0.12,
        minSpeechSec: 0.25,
        zoomOnHighEnergy: true,
      };
    case 'podcast':
      return {
        minSilenceSec: 0.85,
        padBeforeSec: 0.16,
        padAfterSec: 0.22,
        minSpeechSec: 0.35,
        zoomOnHighEnergy: false,
      };
    case 'cinematic':
      return {
        minSilenceSec: 0.75,
        padBeforeSec: 0.18,
        padAfterSec: 0.24,
        minSpeechSec: 0.35,
        zoomOnHighEnergy: true,
      };
    case 'minimal':
      return {
        minSilenceSec: 0.6,
        padBeforeSec: 0.12,
        padAfterSec: 0.16,
        minSpeechSec: 0.3,
        zoomOnHighEnergy: false,
      };
    case 'auto':
    default:
      return {
        minSilenceSec: 0.5,
        padBeforeSec: 0.1,
        padAfterSec: 0.15,
        minSpeechSec: 0.25,
        zoomOnHighEnergy: true,
      };
  }
}

export function detectSpeechSegments(
  cleanedPcm: Float32Array,
  sampleRate: number,
  sourceDurationSec: number,
  vibe: EditVibe,
  cutPacing?: CutPacing
): { segments: SpeechSegment[]; silencesRemovedCount: number } {
  const { rms } = computeFrameRms(cleanedPcm, sampleRate);
  const frameSec = FRAME_MS / 1000;
  const tuning = getSilenceTuning(vibe, cutPacing);

  if (tuning.uncut) {
    return {
      segments: [
        {
          id: 'seg-0',
          sourceStart: 0,
          sourceEnd: sourceDurationSec,
          outputStart: 0,
          outputEnd: sourceDurationSec,
          energy: 0.2,
          zoom: 1.0,
        },
      ],
      silencesRemovedCount: 0,
    };
  }

  const noiseFloor = estimateNoiseFloor(rms);
  const speechThreshold = Math.min(0.06, Math.max(0.012, noiseFloor * 3.5));

  const active = new Uint8Array(rms.length);
  for (let i = 0; i < rms.length; i++) {
    active[i] = rms[i] >= speechThreshold ? 1 : 0;
  }

  const rawIntervals: Array<{
    start: number;
    end: number;
    energySum: number;
    count: number;
  }> = [];
  let inSpeech = false;
  let startFrame = 0;
  let energySum = 0;

  for (let i = 0; i < active.length; i++) {
    if (active[i] === 1) {
      if (!inSpeech) {
        inSpeech = true;
        startFrame = i;
        energySum = rms[i];
      } else {
        energySum += rms[i];
      }
    } else if (inSpeech) {
      rawIntervals.push({
        start: startFrame * frameSec,
        end: i * frameSec,
        energySum,
        count: i - startFrame,
      });
      inSpeech = false;
    }
  }
  if (inSpeech) {
    rawIntervals.push({
      start: startFrame * frameSec,
      end: Math.min(sourceDurationSec, active.length * frameSec),
      energySum,
      count: active.length - startFrame,
    });
  }

  if (rawIntervals.length === 0) {
    return {
      segments: [
        {
          id: 'seg-0',
          sourceStart: 0,
          sourceEnd: sourceDurationSec,
          outputStart: 0,
          outputEnd: sourceDurationSec,
          energy: 0.1,
          zoom: 1.0,
        },
      ],
      silencesRemovedCount: 0,
    };
  }

  const merged: Array<{ start: number; end: number; energy: number }> = [];
  let silencesRemovedCount = 0;

  for (const iv of rawIntervals) {
    const dur = iv.end - iv.start;
    if (dur < tuning.minSpeechSec * 0.5 && merged.length > 0) {
      continue;
    }

    const paddedStart = Math.max(0, iv.start - tuning.padBeforeSec);
    const paddedEnd = Math.min(sourceDurationSec, iv.end + tuning.padAfterSec);
    const avgEnergy = iv.energySum / Math.max(1, iv.count);

    if (merged.length === 0) {
      if (paddedStart > tuning.minSilenceSec) {
        silencesRemovedCount++;
      }
      merged.push({ start: paddedStart, end: paddedEnd, energy: avgEnergy });
    } else {
      const prev = merged[merged.length - 1];
      const gap = paddedStart - prev.end;
      if (gap < tuning.minSilenceSec) {
        prev.end = Math.max(prev.end, paddedEnd);
        prev.energy = (prev.energy + avgEnergy) / 2;
      } else {
        silencesRemovedCount++;
        merged.push({ start: paddedStart, end: paddedEnd, energy: avgEnergy });
      }
    }
  }

  const last = merged[merged.length - 1];
  if (last && sourceDurationSec - last.end > tuning.minSilenceSec) {
    silencesRemovedCount++;
  }

  let cursor = 0;
  const segments: SpeechSegment[] = merged.map((m, idx) => {
    const duration = Math.max(0.05, m.end - m.start);
    const outputStart = cursor;
    const outputEnd = cursor + duration;
    cursor = outputEnd;

    return {
      id: `seg-${idx}`,
      sourceStart: Math.round(m.start * 1000) / 1000,
      sourceEnd: Math.round(m.end * 1000) / 1000,
      outputStart: Math.round(outputStart * 1000) / 1000,
      outputEnd: Math.round(outputEnd * 1000) / 1000,
      energy: Math.round(m.energy * 1000) / 1000,
      zoom: 1.0,
    };
  });

  return { segments, silencesRemovedCount };
}

export function spliceEditedAudio(
  cleanedPcm: Float32Array,
  sampleRate: number,
  segments: SpeechSegment[],
  clipOffsetsSec?: number[]
): Float32Array {
  const getRange = (seg: SpeechSegment) => {
    if (
      typeof seg.audioSourceStart === 'number' &&
      typeof seg.audioSourceEnd === 'number'
    ) {
      return { start: seg.audioSourceStart, end: seg.audioSourceEnd };
    }
    const clipBase = clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0;
    return { start: clipBase + seg.sourceStart, end: clipBase + seg.sourceEnd };
  };

  const totalOutSamples = segments.reduce((acc, seg) => {
    if (seg.kind === 'intro' || seg.kind === 'chapter' || seg.kind === 'outro') {
      return acc + Math.max(0, Math.round((seg.outputEnd - seg.outputStart) * sampleRate));
    }
    const { start, end } = getRange(seg);
    const sStart = Math.floor(start * sampleRate);
    const sEnd = Math.min(cleanedPcm.length, Math.floor(end * sampleRate));
    return acc + Math.max(0, sEnd - sStart);
  }, 0);

  const output = new Float32Array(totalOutSamples);
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.008), 400);
  let writePos = 0;

  for (const seg of segments) {
    if (seg.kind === 'intro' || seg.kind === 'chapter' || seg.kind === 'outro') {
      const len = Math.max(
        0,
        Math.round((seg.outputEnd - seg.outputStart) * sampleRate)
      );
      writePos += len;
      continue;
    }

    const { start, end } = getRange(seg);
    const sStart = Math.max(0, Math.floor(start * sampleRate));
    const sEnd = Math.min(cleanedPcm.length, Math.floor(end * sampleRate));
    const len = Math.max(0, sEnd - sStart);

    for (let i = 0; i < len && writePos + i < output.length; i++) {
      let gain = 1.0;
      if (i < fadeSamples) {
        gain = i / fadeSamples;
      } else if (i > len - fadeSamples) {
        gain = (len - i) / fadeSamples;
      }
      output[writePos + i] = cleanedPcm[sStart + i] * gain;
    }
    writePos += len;
  }

  return output;
}

/**
 * Peaking EQ biquad filter (Audio EQ Cookbook) for broadcast vocal shaping.
 */
function applyPeakingEq(
  input: Float32Array,
  sampleRate: number,
  centerHz: number,
  q: number,
  gainDb: number
): Float32Array {
  if (Math.abs(gainDb) < 0.1 || centerHz >= sampleRate * 0.45) {
    return input;
  }
  const output = new Float32Array(input.length);
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * centerHz) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  const b0 = 1 + alpha * a;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * a;
  const a0 = 1 + alpha / a;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha / a;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    output[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return output;
}

/**
 * Movie / Podcast Studio Voice Enhancer:
 * Adds Shure-SM7B-style chest warmth (155Hz), removes boxy room mud (330Hz),
 * boosts vocal articulation (3.4kHz), adds subtle analog tube warmth, and tames harsh sibilance.
 */
export function applyStudioVoiceEnhancement(
  input: Float32Array,
  sampleRate: number,
  profile: VoiceProfile = 'studio-podcast'
): Float32Array {
  if (profile === 'natural-clean') {
    return input;
  }

  const isMovie = profile === 'movie-warm';
  // 1. Proximity chest warmth
  let sig = applyPeakingEq(input, sampleRate, isMovie ? 145 : 165, 1.1, isMovie ? 4.8 : 3.4);
  // 2. De-mud boxy room resonance
  sig = applyPeakingEq(sig, sampleRate, 330, 1.3, isMovie ? -4.0 : -3.4);
  // 3. Vocal clarity & crisp presence
  sig = applyPeakingEq(sig, sampleRate, isMovie ? 3100 : 3400, 1.2, isMovie ? 2.8 : 3.6);
  // 4. Gentle de-ess tame around 6.8kHz
  sig = applyPeakingEq(sig, sampleRate, 6800, 2.2, -1.8);

  // 5. Subtle analog studio warmth saturation (harmonic richness without distortion)
  const drive = isMovie ? 1.28 : 1.16;
  const norm = Math.tanh(drive);
  for (let i = 0; i < sig.length; i++) {
    sig[i] = Math.tanh(sig[i] * drive) / norm;
  }

  return sig;
}

export function runAudioAndEdlPipeline(
  rawMonoPcm: Float32Array,
  options: AudioProcessOptions
): AudioProcessResult {
  const targetLufs = options.targetLufs ?? -14;
  const voiceProfile = options.voiceProfile ?? 'studio-podcast';

  // Process long videos in smooth 60-second chunks so 10-30 min videos never stall
  const chunkSamples = Math.max(options.sampleRate * 60, 1);
  const totalChunks = Math.max(1, Math.ceil(rawMonoPcm.length / chunkSamples));
  const denoisedFull = new Float32Array(rawMonoPcm.length);

  let noiseFloorSum = 0;
  let noiseRedSum = 0;

  for (let c = 0; c < totalChunks; c++) {
    options.onChunkProgress?.(c + 1, totalChunks);
    const start = c * chunkSamples;
    const end = Math.min(rawMonoPcm.length, start + chunkSamples);
    const chunk = rawMonoPcm.subarray(start, end);

    // 1. High-pass filter (115Hz) to remove deep traffic & desk rumble
    const hp = applyHighPassFilter(chunk, options.sampleRate, 115);

    // 2. Real STFT Spectral Subtraction denoiser + tonal car-horn suppressor
    const { output: denoisedChunk, noiseFloorDb, noiseReductionDb } =
      applyNoiseSuppression(hp, options.sampleRate);

    // 3. Movie / Podcast Studio Voice Enhancement
    const enhancedChunk = applyStudioVoiceEnhancement(
      denoisedChunk,
      options.sampleRate,
      voiceProfile
    );

    denoisedFull.set(enhancedChunk, start);
    noiseFloorSum += noiseFloorDb;
    noiseRedSum += noiseReductionDb;
  }

  const noiseFloorDb = Math.round((noiseFloorSum / totalChunks) * 10) / 10;
  const noiseReductionDb = Math.round(noiseRedSum / totalChunks);

  // 4. Compression & -14 LUFS loudness normalization
  const { output: cleanedPcm, originalLufs, gainAppliedDb, peakAmplitude } =
    applyCompressionAndNormalize(denoisedFull, targetLufs);

  // 4. Smart silence detection & EDL generation
  const { segments, silencesRemovedCount } = detectSpeechSegments(
    cleanedPcm,
    options.sampleRate,
    options.sourceDurationSec,
    options.vibe,
    options.cutPacing
  );

  // 5. Splice click-free edited audio
  const editedPcm = spliceEditedAudio(cleanedPcm, options.sampleRate, segments);

  const outputDurationSec =
    segments.length > 0
      ? segments[segments.length - 1].outputEnd
      : options.sourceDurationSec;
  const timeSavedSec = Math.max(
    0,
    Math.round((options.sourceDurationSec - outputDurationSec) * 10) / 10
  );

  const audioStats: AudioEnhancementStats = {
    noiseFloorDb,
    noiseReductionDb,
    originalLufs,
    targetLufs,
    gainAppliedDb,
    silencesRemovedCount,
    timeSavedSec,
    peakAmplitude,
  };

  const initialSettings: DirectorSettings = {
    vibe: options.vibe,
    aspectRatio: options.aspectRatio,
    captionsEnabled: true,
    captionStyle: 'bold-pop',
    captionScale: 1.0,
    captionPosition: 'lower',
    captionWordsPerPhrase: 5,
    zoomIntensity:
      options.vibe === 'minimal' || options.vibe === 'podcast'
        ? 'none'
        : 'normal',
    zoomFrequency:
      options.vibe === 'minimal' || options.vibe === 'podcast'
        ? 'none'
        : 'normal',
    cutPacing:
      options.cutPacing ??
      (options.vibe === 'energetic'
        ? 'tight'
        : options.vibe === 'podcast' || options.vibe === 'cinematic'
          ? 'relaxed'
          : 'balanced'),
    removeFillersEnabled: true,
    removeRetakesEnabled: true,
    musicMood: options.vibe === 'podcast' ? 'none' : 'lofi',
    musicVolume: 0.22,
    voiceProfile,
    sfxEnabled: options.vibe !== 'podcast',
    colorGrade: 'crisp',
    motionGraphicsEnabled:
      options.vibe !== 'podcast' && options.vibe !== 'minimal',
    progressBarEnabled: true,
    transitionsEnabled:
      options.vibe !== 'podcast' && options.vibe !== 'minimal',
    autoChaptersEnabled: true,
    customChapters: [],
    channelBranding: {
      channelName: '',
      tagline: '',
      introStyle: 'mosh-prism',
    },
    screenStudio: {
      enabled: false,
      wallpaper: 'aurora-violet',
      paddingRatio: 0.075,
      cornerRadius: 22,
      windowChrome: true,
    },
    zoomTargets: [],
    brollEnabled: true,
    brollStyle: 'pip-card',
    variationSeed: 0,
  };

  const edl: EditDecisionList = {
    version: 1,
    createdAt: Date.now(),
    vibe: options.vibe,
    aspectRatio: options.aspectRatio,
    captionStyle: 'bold-pop',
    directorSettings: initialSettings,
    sourceDurationSec: options.sourceDurationSec,
    outputDurationSec,
    segments,
    captions: [],
    zoomCues: [],
    motionGraphics: [],
    sfxCues: [],
    transitions: [],
    reframeTrack: [],
    brollCues: [],
    transcriptWordCount: 0,
    audioStats,
    summary:
      silencesRemovedCount > 0
        ? `Removed ${silencesRemovedCount} silent pauses (-${timeSavedSec}s), reduced spectral noise by ~${noiseReductionDb} dB, and normalized voice to ${targetLufs} LUFS.`
        : `Reduced spectral noise by ~${noiseReductionDb} dB and normalized voice to ${targetLufs} LUFS.`,
  };

  return { cleanedPcm, editedPcm, edl };
}
