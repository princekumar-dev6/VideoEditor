/**
 * Fast linear audio resampler to convert 48 kHz / 44.1 kHz PCM down to
 * Whisper's native 16 kHz mono input rate with minimal CPU overhead.
 */
export function resampleTo16kHz(
  input: Float32Array,
  sourceSampleRate: number
): Float32Array {
  const targetRate = 16000;
  if (sourceSampleRate === targetRate || input.length === 0) {
    return new Float32Array(input);
  }

  const ratio = sourceSampleRate / targetRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(input.length - 1, idx + 1)] ?? s0;
    output[i] = s0 + (s1 - s0) * frac;
  }

  return output;
}
