import { pipeline, env } from '@huggingface/transformers';
import type {
  SpeechLanguageMode,
  TranscriptData,
  TranscriptWord,
} from '../types/edl';

// Prefer browser cache for model weights so subsequent runs are instant
env.allowLocalModels = false;
env.useBrowserCache = true;

const SAMPLE_RATE = 16000;
const WINDOW_SEC = 25;

export interface WhisperWorkerRequest {
  audio16k: Float32Array;
  languageMode: SpeechLanguageMode;
}

export interface WhisperWorkerProgress {
  type: 'progress';
  stage: 'loading_whisper' | 'transcribing';
  percent: number;
  message: string;
}

export interface WhisperWorkerSuccess {
  type: 'done';
  transcript: TranscriptData;
}

export interface WhisperWorkerError {
  type: 'error';
  message: string;
}

type AsrChunk = {
  text: string;
  timestamp: [number, number | null];
};

type AsrOutput = {
  text?: string;
  chunks?: AsrChunk[];
};

type AsrPipelineFn = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<AsrOutput>;

let cachedTranscriber: AsrPipelineFn | null = null;
let cachedModelId: string | null = null;
let cachedDevice: 'webgpu' | 'wasm' = 'wasm';

function getModelIdForMode(mode: SpeechLanguageMode): string {
  // Multilingual whisper-base supports Hindi -> English translation cleanly in browser
  return mode === 'en'
    ? 'onnx-community/whisper-tiny.en'
    : 'onnx-community/whisper-base';
}

async function hasWebGpuSupport(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav?.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function loadTranscriberForDevice(
  modelId: string,
  device: 'webgpu' | 'wasm',
  onProgress: (p: WhisperWorkerProgress) => void
): Promise<AsrPipelineFn> {
  const shortName = modelId.includes('base') ? 'Whisper Multilingual' : 'Whisper EN';
  onProgress({
    type: 'progress',
    stage: 'loading_whisper',
    percent: 56,
    message:
      device === 'webgpu'
        ? `Loading ${shortName} on WebGPU (cached after first run)...`
        : `Loading ${shortName} on WASM CPU (cached after first run)...`,
  });

  const dtype = device === 'webgpu' ? ('fp32' as const) : ('q8' as const);

  return (
    pipeline as unknown as (
      task: string,
      model: string,
      opts: Record<string, unknown>
    ) => Promise<AsrPipelineFn>
  )('automatic-speech-recognition', modelId, {
    device,
    dtype,
    progress_callback: (info: {
      status?: string;
      progress?: number;
      file?: string;
    }) => {
      if (info.status === 'progress' && typeof info.progress === 'number') {
        const pct = Math.min(68, Math.round(56 + info.progress * 0.12));
        onProgress({
          type: 'progress',
          stage: 'loading_whisper',
          percent: pct,
          message: `Downloading ${shortName} (${Math.round(info.progress)}%)...`,
        });
      }
    },
  });
}

async function getOrLoadTranscriber(
  modelId: string,
  forceWasm: boolean,
  onProgress: (p: WhisperWorkerProgress) => void
): Promise<{ fn: AsrPipelineFn; device: 'webgpu' | 'wasm' }> {
  if (
    cachedTranscriber &&
    cachedModelId === modelId &&
    (!forceWasm || cachedDevice === 'wasm')
  ) {
    return { fn: cachedTranscriber, device: cachedDevice };
  }

  const useWebGpu = !forceWasm && (await hasWebGpuSupport());
  const deviceOrder: Array<'webgpu' | 'wasm'> = useWebGpu
    ? ['webgpu', 'wasm']
    : ['wasm'];

  let lastError: unknown = null;
  for (const device of deviceOrder) {
    try {
      const loaded = await loadTranscriberForDevice(modelId, device, onProgress);
      cachedTranscriber = loaded;
      cachedModelId = modelId;
      cachedDevice = device;
      return { fn: loaded, device };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Failed to load local Whisper model.');
}

function expandSegmentToWords(
  text: string,
  segStart: number,
  segEnd: number,
  wordOffsetIdx: number
): TranscriptWord[] {
  const tokens = text
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  if (tokens.length === 0) return [];

  const duration = Math.max(0.15, segEnd - segStart);
  const weights = tokens.map((tok) => Math.max(2, tok.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const words: TranscriptWord[] = [];
  let cursor = segStart;

  for (let i = 0; i < tokens.length; i++) {
    const sliceDur = (weights[i] / totalWeight) * duration;
    const start = cursor;
    const end = Math.max(start + 0.06, cursor + sliceDur);
    cursor = end;

    words.push({
      id: `w-${wordOffsetIdx + i}`,
      text: tokens[i],
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
    });
  }

  return words;
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

async function transcribeInWindows(
  fn: AsrPipelineFn,
  device: 'webgpu' | 'wasm',
  audio16k: Float32Array,
  languageMode: SpeechLanguageMode,
  onProgress: (p: WhisperWorkerProgress) => void
): Promise<TranscriptWord[]> {
  const totalSec = audio16k.length / SAMPLE_RATE;
  const windowSamples = WINDOW_SEC * SAMPLE_RATE;
  const totalWindows = Math.max(1, Math.ceil(audio16k.length / windowSamples));
  const allWords: TranscriptWord[] = [];

  const asrOptions: Record<string, unknown> = {
    return_timestamps: true,
  };

  if (languageMode === 'hi-to-en') {
    asrOptions.language = 'hindi';
    asrOptions.task = 'translate';
  } else if (languageMode === 'auto-to-en') {
    asrOptions.task = 'translate';
  }

  const modeLabel =
    languageMode === 'hi-to-en'
      ? 'Hindi → English'
      : languageMode === 'auto-to-en'
        ? 'Auto → English'
        : 'English';

  for (let w = 0; w < totalWindows; w++) {
    const startSample = w * windowSamples;
    const endSample = Math.min(audio16k.length, startSample + windowSamples);
    const slice = audio16k.subarray(startSample, endSample);
    const windowOffsetSec = startSample / SAMPLE_RATE;
    const windowDurSec = slice.length / SAMPLE_RATE;

    const pct = Math.min(89, Math.round(70 + (w / totalWindows) * 19));
    onProgress({
      type: 'progress',
      stage: 'transcribing',
      percent: pct,
      message: `Translating ${modeLabel} ${formatClock(windowOffsetSec)} / ${formatClock(totalSec)} (${device.toUpperCase()})...`,
    });

    // Skip completely silent windows
    let peak = 0;
    for (let i = 0; i < slice.length; i += 8) {
      const a = Math.abs(slice[i]);
      if (a > peak) peak = a;
    }
    if (peak < 0.004) continue;

    const output = await fn(slice, asrOptions);

    const chunks = output.chunks;
    if (chunks && chunks.length > 0) {
      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        const chText = (ch.text ?? '').trim();
        if (!chText) continue;

        const localStart = Math.max(0, ch.timestamp?.[0] ?? 0);
        const rawEnd = ch.timestamp?.[1];
        const nextStart = chunks[i + 1]?.timestamp?.[0];
        const localEnd = Math.min(
          windowDurSec,
          Math.max(
            localStart + 0.15,
            typeof rawEnd === 'number' && Number.isFinite(rawEnd)
              ? rawEnd
              : typeof nextStart === 'number' && Number.isFinite(nextStart)
                ? nextStart
                : windowDurSec
          )
        );

        const expanded = expandSegmentToWords(
          chText,
          windowOffsetSec + localStart,
          windowOffsetSec + localEnd,
          allWords.length
        );
        allWords.push(...expanded);
      }
    } else if (output.text && output.text.trim()) {
      const expanded = expandSegmentToWords(
        output.text,
        windowOffsetSec,
        windowOffsetSec + windowDurSec,
        allWords.length
      );
      allWords.push(...expanded);
    }
  }

  return allWords;
}

self.onmessage = async (event: MessageEvent<WhisperWorkerRequest>) => {
  try {
    const { audio16k, languageMode = 'auto-to-en' } = event.data;
    const modelId = getModelIdForMode(languageMode);

    let { fn, device } = await getOrLoadTranscriber(modelId, false, (p) => {
      self.postMessage(p);
    });

    let words: TranscriptWord[];
    try {
      words = await transcribeInWindows(
        fn,
        device,
        audio16k,
        languageMode,
        (p) => {
          self.postMessage(p);
        }
      );
    } catch (firstErr) {
      if (device === 'webgpu') {
        cachedTranscriber = null;
        const fallback = await getOrLoadTranscriber(modelId, true, (p) => {
          self.postMessage(p);
        });
        fn = fallback.fn;
        device = fallback.device;
        words = await transcribeInWindows(
          fn,
          device,
          audio16k,
          languageMode,
          (p) => {
            self.postMessage(p);
          }
        );
      } else {
        throw firstErr;
      }
    }

    const fullText = words.map((w) => w.text).join(' ').trim();

    self.postMessage({
      type: 'done',
      transcript: {
        words,
        fullText,
        modelId,
        device,
      },
    } satisfies WhisperWorkerSuccess);
  } catch (err) {
    self.postMessage({
      type: 'error',
      message:
        err instanceof Error ? err.message : 'Whisper transcription failed.',
    } satisfies WhisperWorkerError);
  }
};
