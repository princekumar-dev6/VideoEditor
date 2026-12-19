import { describe, it, expect } from 'vitest';
import { extractTopicKeywords, scheduleBRollCues } from '../brollEngine';
import {
  scoreFrameSharpness,
  suggestThumbnailHeadlines,
} from '../thumbnailGenerator';
import type { BRollAsset, CaptionPhrase, TranscriptData } from '../../types/edl';

describe('Auto B-Roll Engine', () => {
  it('extracts visual topic keywords and schedules keyword-matched + evenly-spaced B-Roll', () => {
    const captions: CaptionPhrase[] = [
      {
        id: 'p0',
        outputStart: 1.0,
        outputEnd: 2.5,
        words: [
          { id: 'w0', text: 'Welcome', outputStart: 1.0, outputEnd: 1.5 },
          { id: 'w1', text: 'to', outputStart: 1.5, outputEnd: 1.8 },
          { id: 'w2', text: 'coding', outputStart: 1.8, outputEnd: 2.5 },
        ],
      },
      {
        id: 'p1',
        outputStart: 8.0,
        outputEnd: 10.0,
        words: [
          { id: 'w3', text: 'Let', outputStart: 8.0, outputEnd: 8.4 },
          { id: 'w4', text: 'us', outputStart: 8.4, outputEnd: 8.7 },
          { id: 'w5', text: 'deploy', outputStart: 8.7, outputEnd: 9.2 },
          { id: 'w6', text: 'laptop', outputStart: 9.2, outputEnd: 10.0 },
        ],
      },
    ];

    const topics = extractTopicKeywords(captions, 5);
    expect(topics.some((t) => t.keyword === 'coding')).toBe(true);
    expect(topics.some((t) => t.keyword === 'laptop')).toBe(true);

    const assets: BRollAsset[] = [
      {
        id: 'a1',
        kind: 'image',
        name: 'laptop-demo',
        url: 'blob:1',
        keywords: ['laptop'],
      },
      {
        id: 'a2',
        kind: 'image',
        name: 'studio-shot',
        url: 'blob:2',
        keywords: ['studio'],
      },
    ];

    const cues = scheduleBRollCues(assets, captions, 35, 'pip-card');
    expect(cues.length).toBe(2);
    const matched = cues.find((c) => c.assetId === 'a1');
    expect(matched?.outputStart).toBeCloseTo(8.0, 1);
    expect(matched?.matchedKeyword).toBe('laptop');
  });
});

describe('AI Sharpest-Frame Thumbnail Generator', () => {
  it('ranks crisp high-edge frames much higher than dark or blurry frames', () => {
    const w = 64;
    const h = 36;
    const flatDark = new Uint8ClampedArray(w * h * 4).fill(5);
    const sharpEdges = new Uint8ClampedArray(w * h * 4);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const val = (x + y) % 2 === 0 ? 210 : 40;
        sharpEdges[idx] = val;
        sharpEdges[idx + 1] = val;
        sharpEdges[idx + 2] = val;
        sharpEdges[idx + 3] = 255;
      }
    }

    expect(scoreFrameSharpness(flatDark, w, h)).toBe(0);
    expect(scoreFrameSharpness(sharpEdges, w, h)).toBeGreaterThan(50);
  });

  it('suggests punchy uppercase thumbnail headlines from the transcript', () => {
    const transcript: TranscriptData = {
      words: [
        { id: 'w0', text: 'Build', start: 0, end: 0.3 },
        { id: 'w1', text: 'free', start: 0.3, end: 0.6 },
        { id: 'w2', text: 'AI', start: 0.6, end: 0.9 },
        { id: 'w3', text: 'apps', start: 0.9, end: 1.2 },
        { id: 'w4', text: 'in', start: 1.2, end: 1.4 },
        { id: 'w5', text: '10', start: 1.4, end: 1.7 },
        { id: 'w6', text: 'minutes', start: 1.7, end: 2.1 },
      ],
      fullText: 'Build free AI apps in 10 minutes',
      modelId: 'test',
      device: 'wasm',
    };

    const headlines = suggestThumbnailHeadlines(transcript, 'demo.mp4');
    expect(headlines.length).toBeGreaterThanOrEqual(2);
    expect(headlines[0]).toContain('BUILD FREE AI APPS');
  });
});
