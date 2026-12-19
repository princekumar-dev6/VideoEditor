import type {
  SpeechSegment,
  TranscriptData,
  ViralShortCandidate,
} from '../types/edl';
import { isEmphasisWord } from './aiDirector';

const HOOK_STARTERS = new Set([
  'how',
  'why',
  'stop',
  'never',
  'secret',
  'here',
  'this',
  'the',
  'dont',
  "don't",
  'what',
  'best',
  'worst',
  'free',
  'if',
  'imagine',
  'watch',
]);

/**
 * OpusClip-style Viral Shorts Extractor:
 * Scans a long video (1–30 min) and ranks the top 3–5 non-overlapping 30–55s
 * highlight clips by Hook Strength, Emphasis Density, Vocal Energy, and Arc Completeness.
 */
export function extractViralShortCandidates(
  videoSegments: SpeechSegment[],
  transcript: TranscriptData | null,
  maxShorts = 5
): ViralShortCandidate[] {
  const onlyVideo = videoSegments.filter((s) => !s.kind || s.kind === 'video');
  if (onlyVideo.length === 0) return [];

  const totalDur = onlyVideo.reduce(
    (acc, s) => acc + Math.max(0.05, s.sourceEnd - s.sourceStart),
    0
  );
  if (totalDur < 12) return [];

  // Re-index contiguous video-only timeline for window scoring
  const indexed = [];
  let cursor = 0;
  for (const seg of onlyVideo) {
    const dur = Math.max(0.05, seg.sourceEnd - seg.sourceStart);
    const audioStart =
      typeof seg.audioSourceStart === 'number'
        ? seg.audioSourceStart
        : seg.sourceStart;
    const audioEnd =
      typeof seg.audioSourceEnd === 'number' ? seg.audioSourceEnd : seg.sourceEnd;
    indexed.push({
      seg,
      start: cursor,
      end: cursor + dur,
      audioStart,
      audioEnd,
    });
    cursor += dur;
  }

  const targetLen = totalDur >= 75 ? 44 : Math.max(15, Math.min(35, totalDur * 0.65));
  const stepSec = Math.max(8, Math.round(targetLen * 0.35));

  interface ScoredWindow {
    startSec: number;
    endSec: number;
    score: number;
    title: string;
    reasons: string[];
    snippet: string;
  }

  const candidates: ScoredWindow[] = [];

  for (let start = 0; start < totalDur - 12; start += stepSec) {
    const idealEnd = Math.min(totalDur, start + targetLen);
    if (idealEnd - start < 12) break;

    // Snap start & end to nearest clean speech segment boundaries
    const startItem =
      indexed.find((x) => x.end > start) ?? indexed[0];
    const endItem =
      [...indexed].reverse().find((x) => x.start < idealEnd) ??
      indexed[indexed.length - 1];

    const winStart = startItem.start;
    const winEnd = Math.min(totalDur, Math.max(winStart + 12, endItem.end));
    const winDur = winEnd - winStart;

    // Gather overlapping segments and transcript words
    const segsInWin = indexed.filter(
      (x) => x.end > winStart && x.start < winEnd
    );
    const avgEnergy =
      segsInWin.reduce((acc, x) => acc + (x.seg.energy || 0.15), 0) /
      Math.max(1, segsInWin.length);

    const winWords = transcript
      ? transcript.words.filter((w) =>
          segsInWin.some(
            (x) => w.start >= x.audioStart - 0.1 && w.end <= x.audioEnd + 0.1
          )
        )
      : [];

    // 1. Hook strength (0..30)
    const first5 = winWords.slice(0, 6);
    const hasHookStarter = first5.some((w) =>
      HOOK_STARTERS.has(w.text.toLowerCase().replace(/[^a-z']/g, ''))
    );
    const hasHookEmphasis = first5.some((w) => isEmphasisWord(w.text));
    const hookScore =
      14 + (hasHookStarter ? 9 : 0) + (hasHookEmphasis ? 7 : 0);

    // 2. Emphasis density & speaking pace (0..30)
    const emphasisCount = winWords.filter((w) => isEmphasisWord(w.text)).length;
    const wps = winWords.length / Math.max(1, winDur);
    const paceBonus = wps >= 1.8 && wps <= 3.8 ? 14 : wps > 0.8 ? 8 : 4;
    const emphasisScore = Math.min(16, emphasisCount * 3) + paceBonus;

    // 3. Vocal energy (0..25)
    const energyScore = Math.min(25, Math.round(avgEnergy * 95));

    // 4. Clean arc length (0..15)
    const arcScore = winDur >= 28 && winDur <= 58 ? 15 : 10;

    const totalScore = Math.min(
      98,
      Math.max(58, Math.round(hookScore + emphasisScore + energyScore + arcScore))
    );

    const reasons: string[] = [];
    if (hasHookStarter || hasHookEmphasis) reasons.push('Strong opening hook');
    if (emphasisCount >= 3) reasons.push(`${emphasisCount} key emphasis moments`);
    if (avgEnergy >= 0.18) reasons.push('High vocal energy');
    if (reasons.length === 0) reasons.push('Clean self-contained segment');

    // Build catchy title from opening phrase
    const titleWords = winWords
      .slice(0, 6)
      .map((w) => w.text.replace(/[.,;]+$/, ''))
      .join(' ')
      .trim();
    const title =
      titleWords.length >= 6
        ? titleWords.charAt(0).toUpperCase() + titleWords.slice(1)
        : `Highlight Clip (${Math.round(winStart)}s–${Math.round(winEnd)}s)`;

    const snippet =
      winWords.length > 0
        ? winWords
            .slice(0, 18)
            .map((w) => w.text)
            .join(' ') + (winWords.length > 18 ? '...' : '')
        : 'High-energy talking highlight ready for 9:16 Reels & Shorts.';

    candidates.push({
      startSec: Math.round(winStart * 100) / 100,
      endSec: Math.round(winEnd * 100) / 100,
      score: totalScore,
      title,
      reasons,
      snippet,
    });
  }

  // Pick top non-overlapping candidates (max overlap < 25%)
  candidates.sort((a, b) => b.score - a.score);
  const picked: ViralShortCandidate[] = [];

  for (const cand of candidates) {
    if (picked.length >= maxShorts) break;
    const overlaps = picked.some((p) => {
      const inter =
        Math.min(p.endSec, cand.endSec) - Math.max(p.startSec, cand.startSec);
      const minLen = Math.min(
        p.endSec - p.startSec,
        cand.endSec - cand.startSec
      );
      return inter > minLen * 0.25;
    });
    if (overlaps) continue;

    picked.push({
      id: `short-${picked.length + 1}`,
      rank: picked.length + 1,
      title: cand.title,
      startSec: cand.startSec,
      endSec: cand.endSec,
      durationSec: Math.round((cand.endSec - cand.startSec) * 10) / 10,
      viralityScore: cand.score,
      reasons: cand.reasons,
      previewSnippet: cand.snippet,
    });
  }

  return picked;
}
