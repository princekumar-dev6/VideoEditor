import { describe, it, expect } from 'vitest';
import {
  applyRetakeAndFillerCuts,
  detectBadRetakeCutIntervals,
  detectFillerCutIntervals,
} from '../retakeAndFillerCutter';
import { extractViralShortCandidates } from '../viralShortsExtractor';
import type { SpeechSegment, TranscriptData, TranscriptWord } from '../../types/edl';

describe('Auto-Remove Bad Retakes & Filler Words', () => {
  it('detects single and two-word spoken fillers', () => {
    const words: TranscriptWord[] = [
      { id: 'w0', text: 'So', start: 0.1, end: 0.3 },
      { id: 'w1', text: 'um', start: 0.35, end: 0.6 },
      { id: 'w2', text: 'you', start: 0.7, end: 0.85 },
      { id: 'w3', text: 'know', start: 0.88, end: 1.1 },
      { id: 'w4', text: 'this', start: 1.2, end: 1.45 },
      { id: 'w5', text: 'works.', start: 1.5, end: 1.9 },
    ];

    const cuts = detectFillerCutIntervals(words);
    expect(cuts.length).toBe(2);
    expect(cuts[0].start).toBeCloseTo(0.35, 2);
    expect(cuts[1].start).toBeCloseTo(0.7, 2);
    expect(cuts[1].end).toBeCloseTo(1.1, 2);
  });

  it('detects restarted bad retakes and removes only the aborted earlier take', () => {
    const words: TranscriptWord[] = [
      // Aborted take 1
      { id: 'w0', text: 'Today', start: 0.5, end: 0.8 },
      { id: 'w1', text: 'we', start: 0.82, end: 0.95 },
      { id: 'w2', text: 'are', start: 0.98, end: 1.1 },
      { id: 'w3', text: 'going', start: 1.12, end: 1.4 },
      // Pause (0.9s) -> Clean retake 2
      { id: 'w4', text: 'Today', start: 2.3, end: 2.6 },
      { id: 'w5', text: 'we', start: 2.62, end: 2.75 },
      { id: 'w6', text: 'are', start: 2.78, end: 2.9 },
      { id: 'w7', text: 'going', start: 2.92, end: 3.2 },
      { id: 'w8', text: 'to', start: 3.22, end: 3.35 },
      { id: 'w9', text: 'build', start: 3.38, end: 3.7 },
      { id: 'w10', text: 'something', start: 3.72, end: 4.1 },
      { id: 'w11', text: 'great.', start: 4.12, end: 4.5 },
    ];

    const retakeCuts = detectBadRetakeCutIntervals(words);
    expect(retakeCuts.length).toBe(1);
    expect(retakeCuts[0].start).toBeCloseTo(0.5, 2);
    expect(retakeCuts[0].end).toBeCloseTo(1.4, 2);

    const segs: SpeechSegment[] = [
      {
        id: 's0',
        kind: 'video',
        clipIndex: 0,
        sourceStart: 0,
        sourceEnd: 5,
        audioSourceStart: 0,
        audioSourceEnd: 5,
        outputStart: 0,
        outputEnd: 5,
        energy: 0.22,
      },
    ];
    const transcript: TranscriptData = {
      words,
      fullText: words.map((w) => w.text).join(' '),
      modelId: 'test',
      device: 'wasm',
    };

    const result = applyRetakeAndFillerCuts(segs, transcript, {
      removeFillers: true,
      removeRetakes: true,
    });
    expect(result.retakesRemovedCount).toBe(1);
    const totalOut = result.segments.reduce(
      (acc, s) => acc + (s.outputEnd - s.outputStart),
      0
    );
    expect(totalOut).toBeLessThan(4.2);
  });
});

describe('Long Video -> Viral Shorts Extractor', () => {
  it('extracts ranked non-overlapping highlight clips from a 3-minute video', () => {
    const segments: SpeechSegment[] = [];
    for (let i = 0; i < 18; i++) {
      segments.push({
        id: `seg-${i}`,
        kind: 'video',
        clipIndex: 0,
        sourceStart: i * 10,
        sourceEnd: (i + 1) * 10,
        audioSourceStart: i * 10,
        audioSourceEnd: (i + 1) * 10,
        outputStart: i * 10,
        outputEnd: (i + 1) * 10,
        energy: i >= 6 && i <= 10 ? 0.3 : 0.16,
      });
    }

    const words: TranscriptWord[] = [
      { id: 'h0', text: 'Stop', start: 60.2, end: 60.6 },
      { id: 'h1', text: 'paying', start: 60.7, end: 61.1 },
      { id: 'h2', text: '$50', start: 61.2, end: 61.7 },
      { id: 'h3', text: 'for', start: 61.8, end: 62.0 },
      { id: 'h4', text: 'free', start: 62.1, end: 62.6 },
      { id: 'h5', text: 'AI', start: 62.7, end: 63.0 },
      { id: 'h6', text: 'tools!', start: 63.1, end: 63.7 },
    ];
    const transcript: TranscriptData = {
      words,
      fullText: words.map((w) => w.text).join(' '),
      modelId: 'test',
      device: 'wasm',
    };

    const shorts = extractViralShortCandidates(segments, transcript, 3);
    expect(shorts.length).toBeGreaterThanOrEqual(2);
    expect(shorts[0].viralityScore).toBeGreaterThanOrEqual(shorts[1].viralityScore);
    expect(shorts[0].title).toContain('Stop paying');
  });
});
