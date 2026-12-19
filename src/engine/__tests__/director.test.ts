import { describe, it, expect } from 'vitest';
import {
  buildOutputCaptionPhrases,
  buildStructuredTimeline,
  createDefaultDirectorSettings,
  evaluateZoomAtTime,
  generateDirectorZoomCues,
  isEmphasisWord,
} from '../aiDirector';
import { findActiveCaptionPhrase } from '../captionRenderer';
import { resampleTo16kHz } from '../resample';
import type { SpeechSegment, TranscriptWord } from '../../types/edl';

describe('Resampler & AI Director v1', () => {
  it('resamples 48kHz audio cleanly down to 16kHz', () => {
    const pcm48k = new Float32Array(48000);
    for (let i = 0; i < pcm48k.length; i++) {
      pcm48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
    }
    const pcm16k = resampleTo16kHz(pcm48k, 48000);
    expect(pcm16k.length).toBe(16000);
  });

  it('flags numbers, percentages, and creator power words as emphasis', () => {
    expect(isEmphasisWord('100%')).toBe(true);
    expect(isEmphasisWord('free')).toBe(true);
    expect(isEmphasisWord('secret!')).toBe(true);
    expect(isEmphasisWord('the')).toBe(false);
  });

  it('maps transcript words across silence cuts and groups into short-form phrases', () => {
    const segments: SpeechSegment[] = [
      {
        id: 'seg-0',
        sourceStart: 0.0,
        sourceEnd: 2.0,
        outputStart: 0.0,
        outputEnd: 2.0,
        energy: 0.2,
      },
      {
        id: 'seg-1',
        sourceStart: 5.0,
        sourceEnd: 7.0,
        outputStart: 2.0,
        outputEnd: 4.0,
        energy: 0.25,
      },
    ];

    const words: TranscriptWord[] = [
      { id: 'w-0', text: 'Here', start: 0.1, end: 0.35 },
      { id: 'w-1', text: 'is', start: 0.36, end: 0.5 },
      { id: 'w-2', text: 'the', start: 0.52, end: 0.7 },
      { id: 'w-3', text: 'secret.', start: 0.72, end: 1.1 },
      // Word inside cut silence (3.0s) should be dropped
      { id: 'w-cut', text: 'um', start: 3.0, end: 3.2 },
      // Second speech segment starts at 5.0s -> maps to output 2.0s
      { id: 'w-4', text: 'Save', start: 5.1, end: 5.4 },
      { id: 'w-5', text: '100%', start: 5.45, end: 5.9 },
      { id: 'w-6', text: 'free!', start: 5.95, end: 6.4 },
    ];

    const phrases = buildOutputCaptionPhrases(words, segments);
    expect(phrases.length).toBe(2);
    expect(phrases[0].words.map((w) => w.text)).toEqual([
      'Here',
      'is',
      'the',
      'secret.',
    ]);
    expect(phrases[1].words.map((w) => w.text)).toEqual([
      'Save',
      '100%',
      'free!',
    ]);
    // Second phrase outputStart should map to ~2.1s
    expect(phrases[1].outputStart).toBeCloseTo(2.1, 1);
    expect(phrases[1].words[1].isEmphasis).toBe(true);

    // Active phrase lookup
    const active = findActiveCaptionPhrase(phrases, 2.3);
    expect(active?.id).toBe(phrases[1].id);
  });

  it('schedules smooth emphasis zoom cues and disables zooms for minimal/podcast vibes', () => {
    const segments: SpeechSegment[] = [
      {
        id: 'seg-0',
        sourceStart: 0,
        sourceEnd: 10,
        outputStart: 0,
        outputEnd: 10,
        energy: 0.2,
      },
    ];
    const words: TranscriptWord[] = [
      { id: 'w-0', text: 'Stop', start: 0.2, end: 0.5 },
      { id: 'w-1', text: 'scrolling!', start: 0.55, end: 1.0 },
      { id: 'w-2', text: 'Save', start: 7.5, end: 7.9 },
      { id: 'w-3', text: '10x', start: 7.95, end: 8.4 },
    ];
    const phrases = buildOutputCaptionPhrases(words, segments);

    expect(generateDirectorZoomCues(segments, phrases, 'minimal')).toEqual([]);
    expect(generateDirectorZoomCues(segments, phrases, 'podcast')).toEqual([]);

    const energeticCues = generateDirectorZoomCues(segments, phrases, 'energetic');
    expect(energeticCues.length).toBe(2);

    const midZoom = evaluateZoomAtTime(
      energeticCues,
      (energeticCues[0].outputStart + energeticCues[0].outputEnd) / 2
    );
    expect(midZoom).toBeCloseTo(1.26, 2);
    expect(evaluateZoomAtTime(energeticCues, 4.5)).toBe(1.0);
  });

  it('injects channel intro and multi-clip chapter part cards cleanly into the timeline', () => {
    const settings = {
      ...createDefaultDirectorSettings('auto', '16:9'),
      autoChaptersEnabled: true,
      channelBranding: {
        channelName: 'MOSH',
        tagline: 'CODING MADE SIMPLE',
        introStyle: 'mosh-prism' as const,
      },
    };
    const mergedSegments: SpeechSegment[] = [
      { id: 'c0', kind: 'video', clipIndex: 0, sourceStart: 0, sourceEnd: 15, outputStart: 0, outputEnd: 15, energy: 0.2 },
      { id: 'c1', kind: 'video', clipIndex: 1, sourceStart: 0, sourceEnd: 15, outputStart: 15, outputEnd: 30, energy: 0.2 },
    ];

    const timeline = buildStructuredTimeline(mergedSegments, null, settings, [0, 15]);
    expect(timeline[0].kind).toBe('intro');
    expect(timeline[0].outputEnd).toBeCloseTo(2.6, 1);
    const chapters = timeline.filter((s) => s.kind === 'chapter');
    expect(chapters.length).toBe(2);
    expect(chapters[0].cardSubtitle).toBe('PART 01');
    expect(chapters[1].cardSubtitle).toBe('PART 02');
  });

  it('uses user-defined custom chapters on timeline when provided', () => {
    const settings = {
      ...createDefaultDirectorSettings('auto', '16:9'),
      autoChaptersEnabled: true,
      customChapters: [
        { id: 'c1', timeSec: 0, title: 'Build Production-Grade Apps with AI' },
        { id: 'c2', timeSec: 20, title: 'Live Demo & Walkthrough' },
      ],
    };
    const segs: SpeechSegment[] = [
      { id: 's0', kind: 'video', clipIndex: 0, sourceStart: 0, sourceEnd: 18, audioSourceStart: 0, audioSourceEnd: 18, outputStart: 0, outputEnd: 18, energy: 0.2 },
      { id: 's1', kind: 'video', clipIndex: 0, sourceStart: 20, sourceEnd: 40, audioSourceStart: 20, audioSourceEnd: 40, outputStart: 18, outputEnd: 38, energy: 0.2 },
    ];

    const timeline = buildStructuredTimeline(segs, null, settings);
    const chapters = timeline.filter((s) => s.kind === 'chapter');
    expect(chapters.length).toBe(2);
    expect(chapters[0].cardTitle).toBe('Build Production-Grade Apps with AI');
    expect(chapters[1].cardTitle).toBe('Live Demo & Walkthrough');
  });

  it('splits a single continuous video segment cleanly at custom chapter timestamps', () => {
    const settings = {
      ...createDefaultDirectorSettings('auto', '16:9'),
      autoChaptersEnabled: true,
      customChapters: [
        { id: 'c1', timeSec: 0, title: 'Intro Part' },
        { id: 'c2', timeSec: 25, title: 'Midpoint Deep Dive' },
      ],
    };
    const singleSeg: SpeechSegment[] = [
      {
        id: 's0',
        kind: 'video',
        clipIndex: 0,
        sourceStart: 0,
        sourceEnd: 60,
        audioSourceStart: 0,
        audioSourceEnd: 60,
        outputStart: 0,
        outputEnd: 60,
        energy: 0.2,
      },
    ];

    const timeline = buildStructuredTimeline(singleSeg, null, settings);
    const chapters = timeline.filter((s) => s.kind === 'chapter');
    expect(chapters.length).toBe(2);
    expect(chapters[0].cardTitle).toBe('Intro Part');
    expect(chapters[1].cardTitle).toBe('Midpoint Deep Dive');
    expect(chapters[1].sourceStart).toBeCloseTo(25, 1);
    expect(chapters[1].rawChapterTimeSec).toBeCloseTo(25, 1);
  });

  it('snaps custom chapters forward (never backwards to an earlier segment) when placed near a segment end or in a silence gap', () => {
    const settings = {
      ...createDefaultDirectorSettings('auto', '16:9'),
      autoChaptersEnabled: true,
      customChapters: [
        { id: 'c1', timeSec: 70.0, title: 'Chapter at 1:10' },
        { id: 'c2', timeSec: 135.0, title: 'Chapter at 2:15' },
      ],
    };
    const segs: SpeechSegment[] = [
      // Segment 0 ends at 70.1s (within 0.15s split margin of 70.0s!)
      { id: 's0', kind: 'video', clipIndex: 0, sourceStart: 0, sourceEnd: 70.1, audioSourceStart: 0, audioSourceEnd: 70.1, outputStart: 0, outputEnd: 70.1, energy: 0.2 },
      // Silence gap from 70.1..71.0, next speech starts at 71.0
      { id: 's1', kind: 'video', clipIndex: 0, sourceStart: 71.0, sourceEnd: 134.0, audioSourceStart: 71.0, audioSourceEnd: 134.0, outputStart: 70.1, outputEnd: 133.1, energy: 0.2 },
      // Silence gap from 134.0..136.0 (chapter at 135.0 falls right inside silence!)
      { id: 's2', kind: 'video', clipIndex: 0, sourceStart: 136.0, sourceEnd: 180.0, audioSourceStart: 136.0, audioSourceEnd: 180.0, outputStart: 133.1, outputEnd: 177.1, energy: 0.2 },
    ];

    const timeline = buildStructuredTimeline(segs, null, settings);
    const chapters = timeline.filter((s) => s.kind === 'chapter');
    expect(chapters.length).toBe(2);
    // Must snap forward to s1 (71.0s), NEVER backwards to s0 (0.0s)
    expect(chapters[0].sourceStart).toBeCloseTo(71.0, 1);
    expect(chapters[0].rawChapterTimeSec).toBeCloseTo(70.0, 1);
    // Must snap forward to s2 (136.0s), NEVER backwards to s1 (71.0s)
    expect(chapters[1].sourceStart).toBeCloseTo(136.0, 1);
    expect(chapters[1].rawChapterTimeSec).toBeCloseTo(135.0, 1);
  });

  it('appends a 3.0s Animated Brand Outro Card block when outroEnabled is true', () => {
    const settings = {
      ...createDefaultDirectorSettings('auto', '16:9'),
      autoChaptersEnabled: false,
      channelBranding: {
        channelName: 'MOSH',
        tagline: 'CODING MADE SIMPLE',
        introStyle: 'mosh-prism' as const,
        outroEnabled: true,
        outroCta: 'LIKE, SHARE & SUBSCRIBE',
      },
    };
    const segs: SpeechSegment[] = [
      { id: 's0', kind: 'video', clipIndex: 0, sourceStart: 0, sourceEnd: 10, outputStart: 0, outputEnd: 10, energy: 0.2 },
    ];
    const timeline = buildStructuredTimeline(segs, null, settings);
    expect(timeline[0].kind).toBe('intro');
    expect(timeline[timeline.length - 1].kind).toBe('outro');
    const outro = timeline[timeline.length - 1];
    expect(outro.outputEnd - outro.outputStart).toBeCloseTo(3.0, 1);
  });
});
