import type { SpeechSegment, TranscriptData, TranscriptWord } from '../types/edl';

const SINGLE_FILLERS = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'erm',
  'er',
  'hmm',
  'ah',
  'ahh',
  'basically',
  'literally',
]);

const TWO_WORD_FILLERS = new Set([
  'you know',
  'i mean',
  'sort of',
  'kind of',
]);

export interface CutInterval {
  start: number;
  end: number;
  reason: 'filler' | 'retake';
}

function normalizeWord(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9']/g, '');
}

/**
 * Detects spoken filler words ("um", "uh", "basically", "you know", etc.)
 * in the word-level transcript and returns safe [start, end] cut intervals.
 */
export function detectFillerCutIntervals(words: TranscriptWord[]): CutInterval[] {
  const cuts: CutInterval[] = [];

  for (let i = 0; i < words.length; i++) {
    const w0 = normalizeWord(words[i].text);
    const w1 = i + 1 < words.length ? normalizeWord(words[i + 1].text) : '';

    // Check 2-word fillers first
    if (w1 && TWO_WORD_FILLERS.has(`${w0} ${w1}`)) {
      const gap = words[i + 1].start - words[i].end;
      if (gap < 0.35) {
        const dur = words[i + 1].end - words[i].start;
        if (dur >= 0.14 && dur <= 1.4) {
          cuts.push({
            start: words[i].start,
            end: words[i + 1].end,
            reason: 'filler',
          });
          i++; // skip second word
          continue;
        }
      }
    }

    if (SINGLE_FILLERS.has(w0)) {
      const dur = words[i].end - words[i].start;
      if (dur >= 0.08 && dur <= 1.0) {
        cuts.push({
          start: words[i].start,
          end: words[i].end,
          reason: 'filler',
        });
      }
    }
  }

  return cuts;
}

interface Clause {
  start: number;
  end: number;
  normWords: string[];
}

function splitIntoClauses(words: TranscriptWord[]): Clause[] {
  if (words.length === 0) return [];
  const clauses: Clause[] = [];
  let bucket: TranscriptWord[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    const normWords = bucket
      .map((w) => normalizeWord(w.text))
      .filter((t) => t.length > 0 && !SINGLE_FILLERS.has(t));
    if (normWords.length > 0) {
      clauses.push({
        start: bucket[0].start,
        end: bucket[bucket.length - 1].end,
        normWords,
      });
    }
    bucket = [];
  };

  for (let i = 0; i < words.length; i++) {
    const prev = bucket[bucket.length - 1];
    const gap = prev ? words[i].start - prev.end : 0;
    const prevEnded = prev ? /[.!?]$/.test(prev.text) : false;

    if (bucket.length > 0 && (prevEnded || gap >= 0.55 || bucket.length >= 16)) {
      flush();
    }
    bucket.push(words[i]);
  }
  flush();

  return clauses;
}

/**
 * Detects bad retakes / restarted sentences (Descript-style):
 * When a speaker starts a line, stumbles/pauses, and restarts with the same
 * opening 3+ words or >= 65% word overlap within 14 seconds, marks the earlier aborted take for removal.
 */
export function detectBadRetakeCutIntervals(
  words: TranscriptWord[]
): CutInterval[] {
  const clauses = splitIntoClauses(words);
  if (clauses.length < 2) return [];

  const cuts: CutInterval[] = [];

  for (let i = 0; i < clauses.length - 1; i++) {
    const a = clauses[i];
    if (a.normWords.length < 2) continue;

    // Look ahead up to 2 clauses within 14 seconds
    for (let j = i + 1; j <= Math.min(clauses.length - 1, i + 2); j++) {
      const b = clauses[j];
      if (b.start - a.end > 14) break;
      if (b.normWords.length < a.normWords.length) continue;

      // Check 1: Exact opening prefix restart (first 3 words match, or 2 words for short false starts)
      const prefixLen = Math.min(3, a.normWords.length, b.normWords.length);
      let prefixMatches = 0;
      for (let k = 0; k < prefixLen; k++) {
        if (a.normWords[k] === b.normWords[k]) prefixMatches++;
      }
      const isPrefixRestart = prefixLen >= 3 && prefixMatches === 3;

      // Check 2: High Jaccard word overlap (>= 65%) where B is the fuller/cleaner take
      const setA = new Set(a.normWords);
      const setB = new Set(b.normWords);
      let shared = 0;
      for (const tok of setA) {
        if (setB.has(tok)) shared++;
      }
      const overlapOnA = shared / Math.max(1, setA.size);
      const isDuplicateTake = setA.size >= 3 && overlapOnA >= 0.72;

      if (isPrefixRestart || isDuplicateTake) {
        cuts.push({
          start: a.start,
          end: a.end,
          reason: 'retake',
        });
        break;
      }
    }
  }

  return cuts;
}

function mergeIntervals(intervals: CutInterval[]): CutInterval[] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: CutInterval[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end + 0.08) {
      prev.end = Math.max(prev.end, curr.end);
      if (curr.reason === 'retake') prev.reason = 'retake';
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

export interface RetakeFillerResult {
  segments: SpeechSegment[];
  fillersRemovedCount: number;
  retakesRemovedCount: number;
}

/**
 * Cleanly subtracts detected filler & bad-retake intervals from base video SpeechSegments,
 * preserving exact video sourceStart/End and kept-audio audioSourceStart/End coordinates.
 */
export function applyRetakeAndFillerCuts(
  videoSegments: SpeechSegment[],
  transcript: TranscriptData | null,
  options: { removeFillers: boolean; removeRetakes: boolean }
): RetakeFillerResult {
  if (
    !transcript ||
    transcript.words.length === 0 ||
    (!options.removeFillers && !options.removeRetakes)
  ) {
    return {
      segments: videoSegments,
      fillersRemovedCount: 0,
      retakesRemovedCount: 0,
    };
  }

  const fillerCuts = options.removeFillers
    ? detectFillerCutIntervals(transcript.words)
    : [];
  const retakeCuts = options.removeRetakes
    ? detectBadRetakeCutIntervals(transcript.words)
    : [];

  const allCuts = mergeIntervals([...retakeCuts, ...fillerCuts]);
  if (allCuts.length === 0) {
    return {
      segments: videoSegments,
      fillersRemovedCount: 0,
      retakesRemovedCount: 0,
    };
  }

  const nextSegments: SpeechSegment[] = [];
  let cursor = 0;

  for (const seg of videoSegments) {
    if (seg.kind && seg.kind !== 'video') {
      nextSegments.push(seg);
      continue;
    }

    const absStart =
      typeof seg.audioSourceStart === 'number'
        ? seg.audioSourceStart
        : seg.sourceStart;
    const absEnd =
      typeof seg.audioSourceEnd === 'number' ? seg.audioSourceEnd : seg.sourceEnd;

    // Collect pieces of [absStart, absEnd] that survive after subtracting allCuts
    let pieces: Array<{ a0: number; a1: number }> = [{ a0: absStart, a1: absEnd }];

    for (const cut of allCuts) {
      if (cut.end <= absStart || cut.start >= absEnd) continue;
      const updated: Array<{ a0: number; a1: number }> = [];
      for (const p of pieces) {
        if (cut.end <= p.a0 || cut.start >= p.a1) {
          updated.push(p);
        } else {
          if (cut.start - p.a0 >= 0.14) {
            updated.push({ a0: p.a0, a1: cut.start });
          }
          if (p.a1 - cut.end >= 0.14) {
            updated.push({ a0: cut.end, a1: p.a1 });
          }
        }
      }
      pieces = updated;
    }

    for (let k = 0; k < pieces.length; k++) {
      const p = pieces[k];
      const deltaStart = p.a0 - absStart;
      const deltaEnd = p.a1 - absStart;
      const dur = Math.max(0.05, p.a1 - p.a0);

      nextSegments.push({
        ...seg,
        id: pieces.length === 1 ? seg.id : `${seg.id}-p${k}`,
        sourceStart: Math.round((seg.sourceStart + deltaStart) * 1000) / 1000,
        sourceEnd: Math.round((seg.sourceStart + deltaEnd) * 1000) / 1000,
        audioSourceStart: Math.round(p.a0 * 1000) / 1000,
        audioSourceEnd: Math.round(p.a1 * 1000) / 1000,
        outputStart: Math.round(cursor * 1000) / 1000,
        outputEnd: Math.round((cursor + dur) * 1000) / 1000,
      });
      cursor += dur;
    }
  }

  return {
    segments: nextSegments.length > 0 ? nextSegments : videoSegments,
    fillersRemovedCount: fillerCuts.length,
    retakesRemovedCount: retakeCuts.length,
  };
}
