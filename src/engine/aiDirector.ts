import type {
  AspectRatioOption,
  CaptionPhrase,
  CaptionStyle,
  CaptionWord,
  ColorGradePreset,
  DirectorSettings,
  EditDecisionList,
  EditVibe,
  MotionGraphicCue,
  MusicMood,
  SfxCue,
  SpeechSegment,
  TranscriptData,
  TranscriptWord,
  TransitionCue,
  ZoomCue,
} from '../types/edl';

const POWER_WORDS = new Set([
  'free',
  'secret',
  'stop',
  'never',
  'always',
  'best',
  'worst',
  'mistake',
  'mistakes',
  'instant',
  'instantly',
  'fast',
  'faster',
  'zero',
  'million',
  'billion',
  'actually',
  'important',
  'crazy',
  'insane',
  'exact',
  'exactly',
  'viral',
  'grow',
  'growth',
  'money',
  'save',
  'saved',
  'hack',
  'truth',
  'warning',
]);

export function getDefaultCaptionStyle(vibe: EditVibe): CaptionStyle {
  switch (vibe) {
    case 'energetic':
    case 'auto':
      return 'bold-pop';
    case 'minimal':
      return 'clean-minimal';
    case 'cinematic':
      return 'neon-glow';
    case 'podcast':
      return 'karaoke-pill';
    default:
      return 'bold-pop';
  }
}

export function getDefaultMusicMood(vibe: EditVibe): MusicMood {
  switch (vibe) {
    case 'energetic':
      return 'upbeat';
    case 'cinematic':
      return 'cinematic';
    case 'minimal':
      return 'lofi';
    case 'podcast':
      return 'none';
    case 'auto':
    default:
      return 'lofi';
  }
}

export function getDefaultColorGrade(vibe: EditVibe): ColorGradePreset {
  switch (vibe) {
    case 'energetic':
      return 'vibrant';
    case 'cinematic':
      return 'cinematic';
    case 'podcast':
      return 'natural';
    case 'minimal':
    case 'auto':
    default:
      return 'crisp';
  }
}

export function createDefaultDirectorSettings(
  vibe: EditVibe,
  aspectRatio: AspectRatioOption
): DirectorSettings {
  return {
    vibe,
    aspectRatio,
    captionStyle: getDefaultCaptionStyle(vibe),
    captionScale: 1.0,
    captionPosition: 'lower',
    captionWordsPerPhrase: vibe === 'energetic' ? 4 : 5,
    zoomIntensity:
      vibe === 'minimal' || vibe === 'podcast'
        ? 'none'
        : vibe === 'energetic'
          ? 'dynamic'
          : vibe === 'cinematic'
            ? 'subtle'
            : 'normal',
    zoomFrequency:
      vibe === 'minimal' || vibe === 'podcast'
        ? 'none'
        : vibe === 'energetic'
          ? 'high'
          : vibe === 'cinematic'
            ? 'low'
            : 'normal',
    cutPacing:
      vibe === 'energetic'
        ? 'tight'
        : vibe === 'podcast' || vibe === 'cinematic'
          ? 'relaxed'
          : 'balanced',
    musicMood: getDefaultMusicMood(vibe),
    musicVolume: vibe === 'energetic' ? 0.26 : 0.22,
    sfxEnabled: vibe !== 'podcast',
    colorGrade: getDefaultColorGrade(vibe),
    motionGraphicsEnabled: vibe !== 'minimal' && vibe !== 'podcast',
    progressBarEnabled: vibe !== 'podcast',
    transitionsEnabled: vibe !== 'minimal' && vibe !== 'podcast',
    variationSeed: 0,
  };
}

export function isEmphasisWord(rawText: string): boolean {
  const cleaned = rawText.replace(/[^a-zA-Z0-9%$]/g, '').toLowerCase();
  if (!cleaned) return false;
  if (/\d/.test(cleaned)) return true;
  if (rawText.includes('!') || rawText.includes('?')) return true;
  return POWER_WORDS.has(cleaned);
}

export function mapSourceTimeToOutput(
  segments: SpeechSegment[],
  sourceTime: number
): number | null {
  for (const seg of segments) {
    if (
      sourceTime >= seg.sourceStart - 0.08 &&
      sourceTime <= seg.sourceEnd + 0.08
    ) {
      const clampedOffset = Math.max(
        0,
        Math.min(seg.sourceEnd - seg.sourceStart, sourceTime - seg.sourceStart)
      );
      return Math.round((seg.outputStart + clampedOffset) * 1000) / 1000;
    }
  }
  return null;
}

export function buildOutputCaptionPhrases(
  words: TranscriptWord[],
  segments: SpeechSegment[],
  maxWordsPerPhrase = 4,
  maxCharsPerPhrase = 24
): CaptionPhrase[] {
  if (words.length === 0 || segments.length === 0) return [];

  const mappedWords: CaptionWord[] = [];

  for (const w of words) {
    const mid = (w.start + w.end) / 2;
    const outMid = mapSourceTimeToOutput(segments, mid);
    if (outMid === null) continue;

    const outStart =
      mapSourceTimeToOutput(segments, w.start) ?? Math.max(0, outMid - 0.12);
    const outEnd =
      mapSourceTimeToOutput(segments, w.end) ??
      Math.max(outStart + 0.1, outMid + 0.12);

    const safeEnd = Math.max(outStart + 0.08, outEnd);
    mappedWords.push({
      id: w.id,
      text: w.text,
      outputStart: outStart,
      outputEnd: safeEnd,
      isEmphasis: w.isEmphasis ?? isEmphasisWord(w.text),
    });
  }

  if (mappedWords.length === 0) return [];

  mappedWords.sort((a, b) => a.outputStart - b.outputStart);
  for (let i = 1; i < mappedWords.length; i++) {
    if (mappedWords[i].outputStart < mappedWords[i - 1].outputEnd) {
      mappedWords[i - 1].outputEnd = Math.max(
        mappedWords[i - 1].outputStart + 0.05,
        mappedWords[i].outputStart
      );
    }
  }

  const phrases: CaptionPhrase[] = [];
  let bucket: CaptionWord[] = [];
  let bucketChars = 0;

  const flush = () => {
    if (bucket.length === 0) return;
    phrases.push({
      id: `phrase-${phrases.length}`,
      words: bucket,
      outputStart: bucket[0].outputStart,
      outputEnd: bucket[bucket.length - 1].outputEnd,
    });
    bucket = [];
    bucketChars = 0;
  };

  for (const word of mappedWords) {
    const prev = bucket[bucket.length - 1];
    const gap = prev ? word.outputStart - prev.outputEnd : 0;
    const endsSentence = prev ? /[.!?,;:]$/.test(prev.text) : false;

    if (
      bucket.length >= maxWordsPerPhrase ||
      (bucket.length > 0 &&
        bucketChars + word.text.length + 1 > maxCharsPerPhrase) ||
      gap > 0.45 ||
      endsSentence
    ) {
      flush();
    }

    bucket.push(word);
    bucketChars += word.text.length + 1;
  }
  flush();

  // Maintain a clean visual breathing gap between consecutive phrases & sentences
  for (let i = 0; i < phrases.length - 1; i++) {
    const curr = phrases[i];
    const next = phrases[i + 1];
    const lastWordText = curr.words[curr.words.length - 1]?.text ?? '';
    const endsSentence = /[.!?]$/.test(lastWordText);
    const desiredGap = endsSentence ? 0.18 : 0.08;

    const currentGap = next.outputStart - curr.outputEnd;
    if (currentGap < desiredGap) {
      const targetEnd = next.outputStart - desiredGap;
      if (targetEnd > curr.outputStart + 0.35) {
        curr.outputEnd = Math.round(targetEnd * 1000) / 1000;
      } else {
        // If phrase is very short, shift next phrase start slightly to preserve breathing room
        const shiftedStart = curr.outputEnd + desiredGap * 0.65;
        if (shiftedStart < next.outputEnd - 0.25) {
          next.outputStart = Math.round(shiftedStart * 1000) / 1000;
        }
      }
    }
  }

  return phrases;
}

export function generateDirectorZoomCues(
  segments: SpeechSegment[],
  captions: CaptionPhrase[],
  vibeOrSettings: EditVibe | DirectorSettings
): ZoomCue[] {
  const settings: DirectorSettings =
    typeof vibeOrSettings === 'string'
      ? createDefaultDirectorSettings(vibeOrSettings, 'original')
      : vibeOrSettings;

  if (settings.zoomIntensity === 'none' || settings.zoomFrequency === 'none') {
    return [];
  }

  const targetZoom =
    settings.zoomIntensity === 'dynamic'
      ? 1.26
      : settings.zoomIntensity === 'subtle'
        ? 1.1
        : 1.18;

  const minCooldownSec =
    settings.zoomFrequency === 'high'
      ? 4.0
      : settings.zoomFrequency === 'low'
        ? 9.0
        : 6.0;

  const cueDurationSec = settings.zoomFrequency === 'high' ? 2.6 : 3.2;

  const cues: ZoomCue[] = [];
  let lastCueEnd = -10;

  if (captions.length > 0) {
    const skipOpeningHook = settings.variationSeed % 2 === 1;
    for (let i = 0; i < captions.length; i++) {
      const phrase = captions[i];
      const hasEmphasis = phrase.words.some((w) => w.isEmphasis);
      const isOpeningHook =
        !skipOpeningHook && i === 0 && phrase.outputStart < 1.8;
      const periodicBeat =
        (settings.zoomFrequency === 'high' &&
          (i + settings.variationSeed) % 2 === 0) ||
        (settings.zoomFrequency === 'normal' &&
          phrase.outputStart - lastCueEnd >= minCooldownSec + 1.5);

      if (
        (isOpeningHook || hasEmphasis || periodicBeat) &&
        phrase.outputStart - lastCueEnd >= minCooldownSec
      ) {
        const end = Math.max(
          phrase.outputEnd + 0.5,
          phrase.outputStart + cueDurationSec
        );
        cues.push({
          id: `zoom-${cues.length}`,
          outputStart: Math.round(phrase.outputStart * 1000) / 1000,
          outputEnd: Math.round(end * 1000) / 1000,
          targetZoom,
          reason: isOpeningHook
            ? 'Opening hook emphasis'
            : hasEmphasis
              ? 'Key phrase emphasis'
              : 'Dynamic pacing beat',
        });
        lastCueEnd = end;
      }
    }
    return cues;
  }

  // Fallback when transcript is empty: schedule smooth periodic zooms across the full timeline
  const totalDur =
    segments.length > 0 ? segments[segments.length - 1].outputEnd : 0;
  for (let t = 0.8; t + cueDurationSec < totalDur; t += minCooldownSec + cueDurationSec) {
    cues.push({
      id: `zoom-${cues.length}`,
      outputStart: Math.round(t * 1000) / 1000,
      outputEnd: Math.round((t + cueDurationSec) * 1000) / 1000,
      targetZoom,
      reason: 'Dynamic pacing zoom',
    });
  }

  return cues;
}

/**
 * Generates Hook Title Cards, Stat/Emphasis Callouts, and periodic Lower-Third
 * Topic Cards so motion graphics feel rich throughout the entire video.
 */
export function generateMotionGraphicCues(
  captions: CaptionPhrase[],
  settings: DirectorSettings,
  totalDurationSec = 0
): MotionGraphicCue[] {
  if (!settings.motionGraphicsEnabled) {
    return [];
  }

  const cues: MotionGraphicCue[] = [];
  const accentPalette = ['#a855f7', '#38bdf8', '#4ade80', '#f472b6', '#facc15'];

  // 1. Opening Hook Title Card (always shown for the first ~3.2s)
  if (captions.length > 0) {
    const firstPhrase = captions[0];
    const hookWords = firstPhrase.words
      .slice(0, 4)
      .map((w) => w.text.replace(/[.,;]+$/, ''))
      .join(' ');
    if (hookWords.length >= 2) {
      cues.push({
        id: 'mg-hook',
        type: 'hook-title',
        outputStart: Math.max(0.1, firstPhrase.outputStart),
        outputEnd: Math.max(3.2, firstPhrase.outputEnd + 1.5),
        title: hookWords,
        subtitle: 'KEY HIGHLIGHT',
        accentColor: accentPalette[settings.variationSeed % accentPalette.length],
      });
    }
  } else if (totalDurationSec >= 2) {
    cues.push({
      id: 'mg-hook',
      type: 'hook-title',
      outputStart: 0.2,
      outputEnd: Math.min(3.5, totalDurationSec * 0.8),
      title: 'WATCH THIS',
      subtitle: 'AUTO-EDITED HIGHLIGHT',
      accentColor: accentPalette[settings.variationSeed % accentPalette.length],
    });
  }

  // 2. Stat & Emphasis Callouts + Periodic Lower-Third Topic Banners
  let lastStatEnd = -10;
  let lastLowerThirdEnd = 6;

  for (let i = 1; i < captions.length; i++) {
    const phrase = captions[i];

    // Stat or power-word popup badge (from 3.0s onward, 5.5s cooldown)
    if (phrase.outputStart >= 3.0 && phrase.outputStart >= lastStatEnd + 5.5) {
      const statWord =
        phrase.words.find((w) => /\d/.test(w.text)) ??
        phrase.words.find((w) => w.isEmphasis);

      if (statWord) {
        const cleanStat = statWord.text.replace(/[.,!?]+$/, '');
        const contextLabel = phrase.words
          .filter((w) => w.id !== statWord.id)
          .slice(0, 2)
          .map((w) => w.text.replace(/[.,!?]+$/, ''))
          .join(' ');

        const end = Math.max(phrase.outputEnd + 1.0, phrase.outputStart + 2.4);
        cues.push({
          id: `mg-stat-${cues.length}`,
          type: 'stat-callout',
          outputStart: phrase.outputStart,
          outputEnd: end,
          title: cleanStat,
          subtitle: contextLabel || 'KEY POINT',
          accentColor:
            accentPalette[
              (cues.length + settings.variationSeed) % accentPalette.length
            ],
        });
        lastStatEnd = end;
        continue;
      }
    }

    // Periodic Lower-Third topic banner every ~22s so 4-min videos stay visually engaging
    if (phrase.outputStart >= lastLowerThirdEnd + 22) {
      const lineText = phrase.words
        .slice(0, 4)
        .map((w) => w.text.replace(/[.,;]+$/, ''))
        .join(' ');
      if (lineText.length >= 4) {
        const end = phrase.outputStart + 3.4;
        cues.push({
          id: `mg-lt-${cues.length}`,
          type: 'lower-third',
          outputStart: phrase.outputStart,
          outputEnd: end,
          title: lineText,
          subtitle: 'HIGHLIGHT',
          accentColor:
            accentPalette[
              (cues.length + 2 + settings.variationSeed) % accentPalette.length
            ],
        });
        lastLowerThirdEnd = end;
      }
    }
  }

  return cues;
}

/**
 * Generates subtle visual transitions on major topic-shift silence cuts (raw gap > 1.2s).
 */
export function generateTransitionCues(
  segments: SpeechSegment[],
  settings: DirectorSettings
): TransitionCue[] {
  if (!settings.transitionsEnabled || segments.length < 2) return [];

  const cues: TransitionCue[] = [];
  let lastTime = -10;

  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const curr = segments[i];
    const rawGap = curr.sourceStart - prev.sourceEnd;

    if (rawGap >= 1.2 && curr.outputStart - lastTime >= 5.0) {
      cues.push({
        id: `tr-${cues.length}`,
        outputTime: curr.outputStart,
        durationSec: 0.22,
        style:
          settings.colorGrade === 'cinematic' || settings.colorGrade === 'warm'
            ? 'light-leak'
            : 'flash-fade',
      });
      lastTime = curr.outputStart;
    }
  }

  return cues;
}

/**
 * Syncs studio SFX cues to Motion Graphic entrances & major cut transitions.
 */
export function generateSfxCues(
  motionGraphics: MotionGraphicCue[],
  transitions: TransitionCue[],
  settings: DirectorSettings
): SfxCue[] {
  if (!settings.sfxEnabled) return [];

  const sfx: SfxCue[] = [];
  for (const mg of motionGraphics) {
    if (mg.type === 'hook-title') {
      sfx.push({
        id: `sfx-${sfx.length}`,
        type: 'riser',
        outputTime: Math.max(0, mg.outputStart - 0.08),
        gain: 0.26,
      });
    } else if (mg.type === 'stat-callout') {
      sfx.push({
        id: `sfx-${sfx.length}`,
        type: 'pop',
        outputTime: mg.outputStart,
        gain: 0.3,
      });
    }
  }

  for (const tr of transitions) {
    sfx.push({
      id: `sfx-${sfx.length}`,
      type: 'whoosh',
      outputTime: Math.max(0, tr.outputTime - 0.08),
      gain: 0.24,
    });
  }

  return sfx;
}

export function evaluateZoomAtTime(
  zoomCues: ZoomCue[],
  outputTimeSec: number
): number {
  for (const cue of zoomCues) {
    if (outputTimeSec >= cue.outputStart && outputTimeSec <= cue.outputEnd) {
      const dur = Math.max(0.2, cue.outputEnd - cue.outputStart);
      const t = (outputTimeSec - cue.outputStart) / dur;
      let envelope = 1;
      if (t < 0.22) {
        const u = t / 0.22;
        envelope = u * u * (3 - 2 * u);
      } else if (t > 0.78) {
        const u = (1 - t) / 0.22;
        envelope = u * u * (3 - 2 * u);
      }
      return 1.0 + (cue.targetZoom - 1.0) * envelope;
    }
  }
  return 1.0;
}

export function applyDirectorToEdl(
  baseEdl: EditDecisionList,
  transcript: TranscriptData | null,
  settingsOrStyle?: Partial<DirectorSettings> | CaptionStyle
): EditDecisionList {
  const defaultSettings = createDefaultDirectorSettings(
    baseEdl.vibe,
    baseEdl.aspectRatio
  );

  const mergedSettings: DirectorSettings =
    typeof settingsOrStyle === 'string'
      ? {
          ...defaultSettings,
          ...(baseEdl.directorSettings ?? {}),
          captionStyle: settingsOrStyle,
        }
      : {
          ...defaultSettings,
          ...(baseEdl.directorSettings ?? {}),
          ...(settingsOrStyle ?? {}),
        };

  const maxChars =
    mergedSettings.captionWordsPerPhrase <= 2
      ? 16
      : mergedSettings.captionWordsPerPhrase >= 5
        ? 32
        : 26;
  const captions = transcript
    ? buildOutputCaptionPhrases(
        transcript.words,
        baseEdl.segments,
        mergedSettings.captionWordsPerPhrase,
        maxChars
      )
    : [];

  const zoomCues = generateDirectorZoomCues(
    baseEdl.segments,
    captions,
    mergedSettings
  );
  const motionGraphics = generateMotionGraphicCues(
    captions,
    mergedSettings,
    baseEdl.outputDurationSec
  );
  const transitions = generateTransitionCues(baseEdl.segments, mergedSettings);
  const sfxCues = generateSfxCues(motionGraphics, transitions, mergedSettings);

  const wordCount = transcript?.words.length ?? 0;
  const parts: string[] = [];
  if (baseEdl.audioStats.silencesRemovedCount > 0) {
    parts.push(
      `cut ${baseEdl.audioStats.silencesRemovedCount} pauses (-${baseEdl.audioStats.timeSavedSec}s)`
    );
  }
  if (captions.length > 0 && mergedSettings.captionStyle !== 'none') {
    parts.push(`${wordCount} animated words`);
  }
  if (motionGraphics.length > 0) {
    parts.push(`${motionGraphics.length} motion graphics`);
  }
  if (mergedSettings.musicMood !== 'none') {
    parts.push(`${mergedSettings.musicMood} music (auto-ducked)`);
  }
  if (mergedSettings.colorGrade !== 'natural') {
    parts.push(`${mergedSettings.colorGrade} color`);
  }

  return {
    ...baseEdl,
    vibe: mergedSettings.vibe,
    aspectRatio: mergedSettings.aspectRatio,
    captionStyle: mergedSettings.captionStyle,
    directorSettings: mergedSettings,
    captions,
    zoomCues,
    motionGraphics,
    sfxCues,
    transitions,
    transcriptWordCount: wordCount,
    summary: `Auto-edited: ${parts.join(', ')}.`,
  };
}
