import type { MusicMood, SfxCue, SfxType } from '../types/edl';

export interface AudioTrackMeta {
  id: MusicMood;
  label: string;
  bpm: number;
  vibeHint: string;
}

export const AUDIO_LIBRARY_TRACKS: AudioTrackMeta[] = [
  { id: 'none', label: 'No Music', bpm: 0, vibeHint: 'Voice only' },
  { id: 'lofi', label: 'Warm Lo-Fi', bpm: 82, vibeHint: 'Chill & creator-friendly' },
  { id: 'upbeat', label: 'Upbeat Pulse', bpm: 118, vibeHint: 'Energetic Reels/Shorts' },
  { id: 'cinematic', label: 'Cinematic Pad', bpm: 74, vibeHint: 'Deep storytelling' },
  { id: 'tech', label: 'Tech Explainer', bpm: 104, vibeHint: 'Crisp & modern' },
  { id: 'corporate', label: 'Minimal Studio', bpm: 96, vibeHint: 'Clean & balanced' },
];

// Simple deterministic PRNG for soft brushed percussion / whoosh noise
function createPrng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const TWO_PI = Math.PI * 2;
const musicLoopCache = new Map<string, Float32Array>();
const sfxPcmCache = new Map<string, Float32Array>();

/**
 * Generates (and caches) a seamlessly looping 4-bar musical bed for the chosen mood.
 * Precomputes chord frequencies outside the sample loop for near-instant synthesis.
 */
export function synthesizeMusicLoop(
  mood: MusicMood,
  sampleRate: number
): Float32Array {
  if (mood === 'none') return new Float32Array(0);

  const cacheKey = `${mood}:${sampleRate}`;
  const cached = musicLoopCache.get(cacheKey);
  if (cached) return cached;

  const meta =
    AUDIO_LIBRARY_TRACKS.find((t) => t.id === mood) ?? AUDIO_LIBRARY_TRACKS[1];
  const bpm = meta.bpm || 90;
  const beatSec = 60 / bpm;
  const barSec = beatSec * 4;
  const loopSec = barSec * 4; // 4 bars
  const totalSamples = Math.max(1, Math.floor(loopSec * sampleRate));
  const out = new Float32Array(totalSamples);
  const rand = createPrng(42 + mood.length * 13);

  const chordsByMood: Record<Exclude<MusicMood, 'none'>, number[][]> = {
    lofi: [
      [53, 57, 60, 64], // Fmaj7
      [52, 55, 59, 62], // Em7
      [50, 53, 57, 60], // Dm7
      [48, 52, 55, 59], // Cmaj7
    ],
    upbeat: [
      [48, 55, 60, 64], // C
      [55, 59, 62, 67], // G
      [57, 60, 64, 69], // Am
      [53, 57, 60, 65], // F
    ],
    cinematic: [
      [45, 52, 57, 60], // Am
      [41, 48, 53, 57], // F
      [48, 55, 60, 64], // C
      [43, 50, 55, 59], // G
    ],
    tech: [
      [52, 59, 64, 67], // Em
      [48, 55, 60, 64], // C
      [50, 57, 62, 66], // D
      [47, 54, 59, 62], // Bm
    ],
    corporate: [
      [55, 59, 62, 67], // G
      [50, 57, 62, 66], // D
      [52, 55, 59, 64], // Em
      [48, 52, 55, 60], // C
    ],
  };

  const chords = chordsByMood[mood];
  const barSamples = Math.floor(barSec * sampleRate);
  const beatSamples = Math.floor(beatSec * sampleRate);
  const invSampleRate = 1 / sampleRate;
  const attackTime = mood === 'cinematic' ? 0.6 : 0.08;
  const hasDecay = mood === 'lofi' || mood === 'corporate';
  const hasPluck = mood === 'upbeat' || mood === 'tech';
  const hasPerc = mood !== 'cinematic';
  const eighthSec = beatSec / 2;
  const pluckDecay = mood === 'tech' ? 14 : 10;
  const kickGain = mood === 'upbeat' ? 0.2 : 0.12;
  const twoBeatSamples = beatSamples * 2;
  const halfBeatSamples = Math.floor(beatSamples / 2);

  for (let bar = 0; bar < 4; bar++) {
    const chord = chords[bar];
    const chordLen = chord.length;
    const invChordLen = 1 / chordLen;
    // Precompute angular frequencies (rad/sec) once per bar instead of per sample
    const chordRad = chord.map((m) => TWO_PI * midiToHz(m));
    const pluckRad = hasPluck
      ? chord.map((m) => TWO_PI * midiToHz(m + 12))
      : null;

    const barStart = bar * barSamples;
    const barEnd = Math.min(totalSamples, barStart + barSamples);

    for (let i = barStart; i < barEnd; i++) {
      const rel = i - barStart;
      const localSec = rel * invSampleRate;
      const t = i * invSampleRate;

      // Smooth chord pad / electric piano envelope per bar
      const attack = Math.min(1, localSec / attackTime);
      const release = Math.min(1, (barSec - localSec) / 0.25);
      const decay = hasDecay ? Math.exp(-localSec * 0.45) : 1.0;
      const env = attack * release * decay;

      let chordSample = 0;
      for (let n = 0; n < chordLen; n++) {
        const phase = chordRad[n] * t;
        // Warm fundamental + gentle 2nd harmonic
        chordSample += Math.sin(phase) * 0.72 + Math.sin(phase * 2) * 0.14;
      }
      chordSample = chordSample * invChordLen * env * 0.26;

      // Subtle rhythmic pulse / arpeggio for upbeat & tech
      let pluckSample = 0;
      if (pluckRad) {
        const stepIdx = Math.floor(localSec / eighthSec);
        const stepLocal = localSec - stepIdx * eighthSec;
        const pluckEnv = Math.exp(-stepLocal * pluckDecay);
        pluckSample =
          Math.sin(pluckRad[stepIdx % chordLen] * t) * pluckEnv * 0.09;
      }

      // Soft muted kick on beats 1 and 3 (skip on cinematic)
      let percSample = 0;
      if (hasPerc) {
        const beatPos = rel % twoBeatSamples;
        const beatLocalSec = beatPos * invSampleRate;
        if (beatLocalSec < 0.14) {
          const kickFreq = 95 * Math.exp(-beatLocalSec * 22) + 42;
          const kickEnv = Math.exp(-beatLocalSec * 18);
          percSample +=
            Math.sin(TWO_PI * kickFreq * beatLocalSec) * kickEnv * kickGain;
        }

        // Gentle brushed off-beat hi-hat
        const offBeatPos = (rel + halfBeatSamples) % beatSamples;
        const offSec = offBeatPos * invSampleRate;
        if (offSec < 0.03) {
          const hatEnv = Math.exp(-offSec * 90);
          percSample += (rand() * 2 - 1) * hatEnv * 0.025;
        }
      }

      out[i] = chordSample + pluckSample + percSample;
    }
  }

  // Gentle 1-pole low-pass filter so the bed sits warmly underneath human speech
  const alpha = mood === 'upbeat' || mood === 'tech' ? 0.22 : 0.14;
  let prev = 0;
  for (let i = 0; i < out.length; i++) {
    prev = prev + alpha * (out[i] - prev);
    out[i] = prev;
  }

  // Keep cache bounded to 6 moods
  if (musicLoopCache.size >= 6) {
    const oldest = musicLoopCache.keys().next().value;
    if (oldest) musicLoopCache.delete(oldest);
  }
  musicLoopCache.set(cacheKey, out);
  return out;
}

/**
 * Generates (and caches) crisp procedural studio SFX PCM.
 */
export function synthesizeSfx(type: SfxType, sampleRate: number): Float32Array {
  const cacheKey = `${type}:${sampleRate}`;
  const cached = sfxPcmCache.get(cacheKey);
  if (cached) return cached;

  const rand = createPrng(99 + type.length * 7);
  let out: Float32Array;

  if (type === 'pop') {
    const len = Math.floor(sampleRate * 0.085);
    out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const freq = 580 * Math.exp(-t * 28) + 180;
      const env =
        Math.sin(Math.min(1, t / 0.008) * (Math.PI / 2)) * Math.exp(-t * 36);
      out[i] = Math.sin(TWO_PI * freq * t) * env * 0.45;
    }
  } else if (type === 'ding') {
    const len = Math.floor(sampleRate * 0.36);
    out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.006) * Math.exp(-t * 9);
      out[i] =
        (Math.sin(TWO_PI * 1046.5 * t) * 0.6 +
          Math.sin(TWO_PI * 1568.0 * t) * 0.28 +
          Math.sin(TWO_PI * 2093.0 * t) * 0.12) *
        env *
        0.3;
    }
  } else if (type === 'riser') {
    const len = Math.floor(sampleRate * 0.42);
    out = new Float32Array(len);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const env = u * u * (1 - Math.pow(u, 6));
      const noise = rand() * 2 - 1;
      const alpha = 0.04 + u * 0.35;
      lp += alpha * (noise - lp);
      const tone = Math.sin(TWO_PI * (220 + u * 440) * (i / sampleRate));
      out[i] = (lp * 0.55 + tone * 0.25) * env * 0.32;
    }
  } else {
    // 'whoosh'
    const len = Math.floor(sampleRate * 0.28);
    out = new Float32Array(len);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const bell = Math.sin(Math.PI * u);
      const noise = rand() * 2 - 1;
      const alpha = 0.05 + bell * 0.3;
      lp += alpha * (noise - lp);
      out[i] = lp * bell * 0.42;
    }
  }

  sfxPcmCache.set(cacheKey, out);
  return out;
}

/**
 * Mixes enhanced voice PCM with background music (with automatic voice ducking)
 * and exact-timestamp SFX cues. Output is soft-limited so it never clips.
 */
export function mixVoiceWithAudioLibrary(
  voicePcm: Float32Array,
  sampleRate: number,
  musicMood: MusicMood,
  musicVolume: number,
  sfxCues: SfxCue[],
  sfxEnabled: boolean
): Float32Array {
  const out = new Float32Array(voicePcm.length);
  out.set(voicePcm);

  // 1. Mix background music with smooth automatic voice ducking
  if (musicMood !== 'none' && musicVolume > 0.001 && voicePcm.length > 0) {
    const loop = synthesizeMusicLoop(musicMood, sampleRate);
    if (loop.length > 0) {
      const clampedVol = Math.max(0.04, Math.min(0.45, musicVolume));
      const fadeInSamples = Math.min(voicePcm.length, Math.floor(sampleRate * 0.6));
      const fadeOutSamples = Math.min(voicePcm.length, Math.floor(sampleRate * 1.2));

      // Compute smooth voice envelope per 25ms block for auto-ducking
      const blockSize = Math.max(1, Math.floor(sampleRate * 0.025));
      let duckGain = 1.0;
      const duckAttack = 0.35; // duck quickly when speaker starts
      const duckRelease = 0.08; // swell gently back during pauses

      const loopLen = loop.length;
      const fadeOutStart = voicePcm.length - fadeOutSamples;
      let loopIdx = 0;

      for (let start = 0; start < voicePcm.length; start += blockSize) {
        const end = Math.min(voicePcm.length, start + blockSize);
        let sumSq = 0;
        for (let i = start; i < end; i++) {
          const s = voicePcm[i];
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, end - start));

        // When speaker RMS > 0.018, duck music down to 22% (-13 dB)
        const targetDuck = rms > 0.018 ? 0.22 : 1.0;
        const coeff = targetDuck < duckGain ? duckAttack : duckRelease;
        duckGain += coeff * (targetDuck - duckGain);
        const blockGain = clampedVol * duckGain;

        for (let i = start; i < end; i++) {
          let gain = blockGain;
          if (i < fadeInSamples) {
            gain *= i / fadeInSamples;
          } else if (i > fadeOutStart) {
            gain *= (voicePcm.length - i) / fadeOutSamples;
          }
          out[i] += loop[loopIdx] * gain;
          loopIdx++;
          if (loopIdx >= loopLen) loopIdx = 0;
        }
      }
    }
  }

  // 2. Overlay SFX cues at exact output timestamps
  if (sfxEnabled && sfxCues.length > 0) {
    const sfxCache = new Map<SfxType, Float32Array>();
    for (const cue of sfxCues) {
      let sfxPcm = sfxCache.get(cue.type);
      if (!sfxPcm) {
        sfxPcm = synthesizeSfx(cue.type, sampleRate);
        sfxCache.set(cue.type, sfxPcm);
      }
      const startSample = Math.max(0, Math.floor(cue.outputTime * sampleRate));
      const gain = Math.max(0.05, Math.min(0.6, cue.gain));
      for (let i = 0; i < sfxPcm.length && startSample + i < out.length; i++) {
        out[startSample + i] += sfxPcm[i] * gain;
      }
    }
  }

  // 3. True-peak soft-knee protection (-0.8 dBFS = 0.912)
  const ceiling = 0.912;
  const knee = 0.72;
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]);
    if (a > knee) {
      const excess = (a - knee) / (ceiling - knee);
      out[i] = Math.sign(out[i]) * (knee + (ceiling - knee) * Math.tanh(excess));
    }
  }

  return out;
}
