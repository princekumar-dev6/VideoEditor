import { describe, it, expect } from 'vitest';
import {
  mixVoiceWithAudioLibrary,
  synthesizeMusicLoop,
  synthesizeSfx,
} from '../audioLibrary';
import {
  buildOutputCaptionPhrases,
  createDefaultDirectorSettings,
  generateMotionGraphicCues,
  generateSfxCues,
  generateTransitionCues,
} from '../aiDirector';
import { interpretUserFeedback } from '../feedbackEngine';
import type { SpeechSegment, TranscriptWord } from '../../types/edl';

describe('Audio Library, Auto-Ducking & Motion Graphics', () => {
  const sampleRate = 16000;

  it('synthesizes non-silent loops for all music moods and studio SFX', () => {
    const lofi = synthesizeMusicLoop('lofi', sampleRate);
    const upbeat = synthesizeMusicLoop('upbeat', sampleRate);
    const none = synthesizeMusicLoop('none', sampleRate);
    const whoosh = synthesizeSfx('whoosh', sampleRate);
    const pop = synthesizeSfx('pop', sampleRate);

    expect(lofi.length).toBeGreaterThan(sampleRate * 4);
    expect(upbeat.length).toBeGreaterThan(sampleRate * 4);
    expect(none.length).toBe(0);
    expect(whoosh.length).toBeGreaterThan(1000);
    expect(pop.length).toBeGreaterThan(500);

    let peak = 0;
    for (let i = 0; i < lofi.length; i++) {
      if (Math.abs(lofi[i]) > peak) peak = Math.abs(lofi[i]);
    }
    expect(peak).toBeGreaterThan(0.01);
  });

  it('auto-ducks music under active speech and protects peaks under -0.8 dBFS', () => {
    // 2s loud speech + 2s silence
    const voice = new Float32Array(sampleRate * 4);
    for (let i = 0; i < sampleRate * 2; i++) {
      voice[i] = Math.sin((2 * Math.PI * 300 * i) / sampleRate) * 0.6;
    }

    const mixed = mixVoiceWithAudioLibrary(
      voice,
      sampleRate,
      'upbeat',
      0.3,
      [{ id: 'sfx-0', type: 'pop', outputTime: 2.5, gain: 0.3 }],
      true
    );

    expect(mixed.length).toBe(voice.length);

    // Peak never exceeds soft-limiter ceiling
    let peak = 0;
    for (let i = 0; i < mixed.length; i++) {
      if (Math.abs(mixed[i]) > peak) peak = Math.abs(mixed[i]);
    }
    expect(peak).toBeLessThanOrEqual(0.913);

    // During silent second half (3.0s..3.5s), music should be clearly audible
    let musicOnlySq = 0;
    for (let i = Math.floor(sampleRate * 3.0); i < Math.floor(sampleRate * 3.5); i++) {
      musicOnlySq += mixed[i] * mixed[i];
    }
    expect(Math.sqrt(musicOnlySq / (sampleRate * 0.5))).toBeGreaterThan(0.004);
  });

  it('generates Hook Title Cards, Stat Callouts, Transitions, and synced SFX cues', () => {
    const settings = createDefaultDirectorSettings('energetic', '9:16');
    const segments: SpeechSegment[] = [
      { id: 'seg-0', sourceStart: 0, sourceEnd: 4, outputStart: 0, outputEnd: 4, energy: 0.25 },
      { id: 'seg-1', sourceStart: 7, sourceEnd: 12, outputStart: 4, outputEnd: 9, energy: 0.28 },
    ];
    const words: TranscriptWord[] = [
      { id: 'w-0', text: 'Stop', start: 0.2, end: 0.5 },
      { id: 'w-1', text: 'paying', start: 0.52, end: 0.9 },
      { id: 'w-2', text: 'monthly!', start: 0.95, end: 1.4 },
      { id: 'w-3', text: 'Save', start: 9.2, end: 9.6 },
      { id: 'w-4', text: '100%', start: 9.65, end: 10.1 },
      { id: 'w-5', text: 'today', start: 10.15, end: 10.6 },
    ];

    const captions = buildOutputCaptionPhrases(words, segments);
    const graphics = generateMotionGraphicCues(captions, settings);
    const transitions = generateTransitionCues(segments, settings);
    const sfx = generateSfxCues(graphics, transitions, settings);

    expect(graphics.some((g) => g.type === 'hook-title')).toBe(true);
    expect(graphics.some((g) => g.type === 'stat-callout' && g.title === '100%')).toBe(true);
    expect(transitions.length).toBe(1);
    expect(sfx.length).toBeGreaterThanOrEqual(3);
  });

  it('interprets Iteration 4 music, color, SFX, and motion graphic feedback', () => {
    const v1 = createDefaultDirectorSettings('energetic', '9:16');
    const v2 = interpretUserFeedback(
      v1,
      'calmer music, cinematic color, simpler effects, no sfx'
    );

    expect(v2.nextSettings.musicMood).toBe('lofi');
    expect(v2.nextSettings.colorGrade).toBe('cinematic');
    expect(v2.nextSettings.motionGraphicsEnabled).toBe(false);
    expect(v2.nextSettings.transitionsEnabled).toBe(false);
    expect(v2.nextSettings.sfxEnabled).toBe(false);

    const v3 = interpretUserFeedback(v2.nextSettings, 'no music');
    expect(v3.nextSettings.musicMood).toBe('none');
    expect(v3.nextSettings.colorGrade).toBe('cinematic'); // preserved!
  });
});
