import { describe, it, expect } from 'vitest';
import { createDefaultDirectorSettings } from '../aiDirector';
import { interpretUserFeedback } from '../feedbackEngine';
import { detectSpeechSegments } from '../audioDsp';

describe('Feedback-Driven Regeneration Engine', () => {
  it('parses a multi-part critique into targeted DirectorSettings changes', () => {
    const v1 = createDefaultDirectorSettings('energetic', 'original');
    const result = interpretUserFeedback(
      v1,
      'Too many zooms, make captions bigger and centered, keep natural pauses, use karaoke style'
    );

    expect(result.usedAlternateTake).toBe(false);
    expect(result.nextSettings.zoomFrequency).toBe('normal');
    expect(result.nextSettings.captionScale).toBeGreaterThan(1.0);
    expect(result.nextSettings.captionPosition).toBe('center');
    expect(result.nextSettings.cutPacing).toBe('relaxed');
    expect(result.nextSettings.captionStyle).toBe('karaoke-pill');
    expect(result.changelog.length).toBeGreaterThan(10);
  });

  it('preserves earlier fixes across multiple feedback iterations (diff-aware)', () => {
    const v1 = createDefaultDirectorSettings('auto', 'original');

    // v2: User removes zooms and switches to 9:16
    const v2 = interpretUserFeedback(v1, 'no zooms and make it 9:16 vertical');
    expect(v2.nextSettings.zoomFrequency).toBe('none');
    expect(v2.nextSettings.zoomIntensity).toBe('none');
    expect(v2.nextSettings.aspectRatio).toBe('9:16');

    // v3: User only asks for faster cuts and fewer words per caption
    const v3 = interpretUserFeedback(
      v2.nextSettings,
      'faster cuts and fewer words per caption'
    );
    expect(v3.nextSettings.cutPacing).toBe('tight');
    expect(v3.nextSettings.captionWordsPerPhrase).toBe(2);
    // Earlier fixes MUST stay preserved!
    expect(v3.nextSettings.zoomFrequency).toBe('none');
    expect(v3.nextSettings.zoomIntensity).toBe('none');
    expect(v3.nextSettings.aspectRatio).toBe('9:16');
  });

  it('generates a fresh alternate take when feedback is empty', () => {
    const v1 = createDefaultDirectorSettings('auto', 'original');
    const alt = interpretUserFeedback(v1, '');

    expect(alt.usedAlternateTake).toBe(true);
    expect(alt.nextSettings.captionStyle).not.toBe(v1.captionStyle);
    expect(alt.nextSettings.variationSeed).toBe(v1.variationSeed + 1);
  });

  it('respects uncut pacing when user asks not to cut pauses', () => {
    const v1 = createDefaultDirectorSettings('energetic', 'original');
    const v2 = interpretUserFeedback(v1, "don't cut pauses");
    expect(v2.nextSettings.cutPacing).toBe('uncut');

    const pcm = new Float32Array(16000 * 4); // 4s silence
    const { segments, silencesRemovedCount } = detectSpeechSegments(
      pcm,
      16000,
      4.0,
      v2.nextSettings.vibe,
      v2.nextSettings.cutPacing
    );
    expect(segments.length).toBe(1);
    expect(segments[0].outputEnd).toBe(4.0);
    expect(silencesRemovedCount).toBe(0);
  });
});
