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
    captionsEnabled: true,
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
    removeFillersEnabled: true,
    removeRetakesEnabled: true,
    musicMood: getDefaultMusicMood(vibe),
    musicVolume: vibe === 'energetic' ? 0.26 : 0.22,
    voiceProfile: 'studio-podcast',
    sfxEnabled: vibe !== 'podcast',
    colorGrade: getDefaultColorGrade(vibe),
    motionGraphicsEnabled: vibe !== 'minimal' && vibe !== 'podcast',
    progressBarEnabled: vibe !== 'podcast',
    transitionsEnabled: vibe !== 'minimal' && vibe !== 'podcast',
    autoChaptersEnabled: true,
    customChapters: [],
    channelBranding: {
      channelName: '',
      tagline: '',
      introStyle: 'mosh-prism',
    },
    screenStudio: {
      enabled: false,
      wallpaper: 'aurora-violet',
      paddingRatio: 0.075,
      cornerRadius: 22,
      windowChrome: true,
    },
    zoomTargets: [],
    brollEnabled: true,
    brollStyle: 'pip-card',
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
  combinedSourceTime: number,
  clipOffsetsSec?: number[]
): number | null {
  for (const seg of segments) {
    if (seg.kind === 'intro' || seg.kind === 'chapter' || seg.kind === 'outro') continue;
    const absStart =
      typeof seg.audioSourceStart === 'number'
        ? seg.audioSourceStart
        : (clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0) + seg.sourceStart;
    const absEnd =
      typeof seg.audioSourceEnd === 'number'
        ? seg.audioSourceEnd
        : (clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0) + seg.sourceEnd;
    if (
      combinedSourceTime >= absStart - 0.08 &&
      combinedSourceTime <= absEnd + 0.08
    ) {
      const clampedOffset = Math.max(
        0,
        Math.min(absEnd - absStart, combinedSourceTime - absStart)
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
  maxCharsPerPhrase = 24,
  clipOffsetsSec?: number[]
): CaptionPhrase[] {
  if (words.length === 0 || segments.length === 0) return [];

  const mappedWords: CaptionWord[] = [];

  for (const w of words) {
    const mid = (w.start + w.end) / 2;
    const outMid = mapSourceTimeToOutput(segments, mid, clipOffsetsSec);
    if (outMid === null) continue;

    const outStart =
      mapSourceTimeToOutput(segments, w.start, clipOffsetsSec) ??
      Math.max(0, outMid - 0.12);
    const outEnd =
      mapSourceTimeToOutput(segments, w.end, clipOffsetsSec) ??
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
const FALLBACK_CHAPTER_TITLES = [
  'Introduction & Overview',
  'Core Walkthrough',
  'Key Details & Tips',
  'Deep Dive',
  'Final Summary',
];

function extractChapterTitleFromTranscript(
  transcript: TranscriptData | null,
  combinedStartSec: number,
  partIndex: number
): string {
  if (transcript && transcript.words.length > 0) {
    const nearby = transcript.words.filter(
      (w) => w.start >= combinedStartSec - 0.3 && w.start <= combinedStartSec + 8
    );
    if (nearby.length >= 2) {
      const phrase = nearby
        .slice(0, 5)
        .map((w) => w.text.replace(/[.,;!?]+$/, ''))
        .join(' ')
        .trim();
      if (phrase.length >= 4) {
        return phrase.charAt(0).toUpperCase() + phrase.slice(1);
      }
    }
  }
  return (
    FALLBACK_CHAPTER_TITLES[partIndex % FALLBACK_CHAPTER_TITLES.length] ??
    `Part ${partIndex + 1}`
  );
}

/**
 * Builds the unified timeline by injecting:
 * 1) Optional 2.6s full-screen Channel Intro before video starts
 * 2) Optional 1.8s full-screen Chapter Part Divider cards (at clip boundaries or every ~55s)
 */
export function buildStructuredTimeline(
  rawVideoSegments: SpeechSegment[],
  transcript: TranscriptData | null,
  settings: DirectorSettings,
  clipOffsetsSec?: number[]
): SpeechSegment[] {
  let videoSegs = rawVideoSegments.filter(
    (s) => !s.kind || s.kind === 'video'
  );
  if (videoSegs.length === 0) return [];

  // Determine which video segment indices open a Chapter Part Card
  // Priority 1: User-defined custom chapters on the timeline
  // Priority 2: Auto-create chapters if user didn't provide custom chapters
  const chapterBySegIndex = new Map<number, { title: string; rawTime?: number }>();
  const customList = (settings.customChapters ?? [])
    .filter((c) => c.title.trim().length > 0)
    .sort((a, b) => a.timeSec - b.timeSec);

  if (customList.length > 0) {
    // 1. Split any continuous video segment strictly containing ch.timeSec (0.15s margin)
    for (const ch of customList) {
      const splitNext: SpeechSegment[] = [];
      for (const seg of videoSegs) {
        const segAudioStart =
          typeof seg.audioSourceStart === 'number'
            ? seg.audioSourceStart
            : (clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0) + seg.sourceStart;
        const segAudioEnd =
          typeof seg.audioSourceEnd === 'number'
            ? seg.audioSourceEnd
            : (clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0) + seg.sourceEnd;

        if (ch.timeSec > segAudioStart + 0.15 && ch.timeSec < segAudioEnd - 0.15) {
          const offset = ch.timeSec - segAudioStart;
          splitNext.push({
            ...seg,
            id: `${seg.id}-pre-${ch.id}`,
            sourceEnd: Math.round((seg.sourceStart + offset) * 1000) / 1000,
            audioSourceEnd: Math.round(ch.timeSec * 1000) / 1000,
          });
          splitNext.push({
            ...seg,
            id: `${seg.id}-post-${ch.id}`,
            sourceStart: Math.round((seg.sourceStart + offset) * 1000) / 1000,
            audioSourceStart: Math.round(ch.timeSec * 1000) / 1000,
          });
        } else {
          splitNext.push(seg);
        }
      }
      videoSegs = splitNext;
    }

    // 2. Snap each custom chapter to the FIRST segment starting at or after ch.timeSec - 0.20s
    // (NEVER snapping backwards to an earlier segment start!)
    for (const ch of customList) {
      let chosenIdx = -1;
      for (let i = 0; i < videoSegs.length; i++) {
        if (chapterBySegIndex.has(i)) continue;
        const seg = videoSegs[i];
        const segAudioStart =
          typeof seg.audioSourceStart === 'number'
            ? seg.audioSourceStart
            : (clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0) + seg.sourceStart;
        if (segAudioStart >= ch.timeSec - 0.2) {
          chosenIdx = i;
          break;
        }
      }
      if (chosenIdx === -1) {
        for (let i = videoSegs.length - 1; i >= 0; i--) {
          if (!chapterBySegIndex.has(i)) {
            chosenIdx = i;
            break;
          }
        }
      }
      if (chosenIdx >= 0) {
        chapterBySegIndex.set(chosenIdx, {
          title: ch.title.trim(),
          rawTime: ch.timeSec,
        });
      }
    }
  }

  const totalVideoDur = videoSegs.reduce(
    (acc, s) => acc + Math.max(0.05, s.sourceEnd - s.sourceStart),
    0
  );

  if (customList.length === 0 && settings.autoChaptersEnabled && totalVideoDur >= 20) {
    const uniqueClips = new Set(videoSegs.map((s) => s.clipIndex ?? 0));
    if (uniqueClips.size > 1) {
      let lastClip = -1;
      videoSegs.forEach((seg, idx) => {
        const ci = seg.clipIndex ?? 0;
        if (ci !== lastClip) {
          chapterBySegIndex.set(idx, { title: '' });
          lastClip = ci;
        }
      });
    } else if (totalVideoDur >= 40) {
      const targetParts =
        totalVideoDur >= 600
          ? 6
          : totalVideoDur >= 300
            ? 5
            : totalVideoDur >= 160
              ? 4
              : totalVideoDur >= 90
                ? 3
                : 2;
      const partStep = totalVideoDur / targetParts;
      chapterBySegIndex.set(0, { title: '' });
      let accum = 0;
      let nextBoundary = partStep;
      for (let i = 0; i < videoSegs.length; i++) {
        if (
          i > 0 &&
          accum >= nextBoundary &&
          chapterBySegIndex.size < targetParts
        ) {
          chapterBySegIndex.set(i, { title: '' });
          nextBoundary += partStep;
        }
        accum += Math.max(0.05, videoSegs[i].sourceEnd - videoSegs[i].sourceStart);
      }
    }
  }

  const timeline: SpeechSegment[] = [];
  let cursor = 0;

  // 1. Optional 2.6s Channel Intro block
  if (settings.channelBranding?.channelName?.trim()) {
    const introDur = 2.6;
    timeline.push({
      id: 'seg-intro',
      kind: 'intro',
      clipIndex: 0,
      sourceStart: 0,
      sourceEnd: 0,
      outputStart: 0,
      outputEnd: introDur,
      energy: 0,
      cardTitle: settings.channelBranding.channelName.trim(),
      cardSubtitle: settings.channelBranding.tagline.trim(),
    });
    cursor = introDur;
  }

  // 2. Interleave Chapter Part Cards + Video Segments
  let partCounter = 0;
  for (let i = 0; i < videoSegs.length; i++) {
    const seg = videoSegs[i];
    if (chapterBySegIndex.has(i)) {
      const chapterInfo = chapterBySegIndex.get(i)!;
      const customTitle = chapterInfo.title;
      const segAudioStart =
        typeof seg.audioSourceStart === 'number'
          ? seg.audioSourceStart
          : (clipOffsetsSec?.[seg.clipIndex ?? 0] ?? 0) + seg.sourceStart;
      const chapterDur = 1.8;
      const partNum = (partCounter + 1).toString().padStart(2, '0');
      const title =
        customTitle ||
        extractChapterTitleFromTranscript(
          transcript,
          segAudioStart,
          partCounter
        );
      timeline.push({
        id: `seg-chapter-${partCounter}`,
        kind: 'chapter',
        clipIndex: seg.clipIndex ?? 0,
        sourceStart: seg.sourceStart,
        sourceEnd: seg.sourceStart,
        outputStart: Math.round(cursor * 1000) / 1000,
        outputEnd: Math.round((cursor + chapterDur) * 1000) / 1000,
        energy: 0,
        cardSubtitle: `PART ${partNum}`,
        cardTitle: title,
        rawChapterTimeSec: chapterInfo.rawTime,
      });
      cursor += chapterDur;
      partCounter++;
    }

    const dur = Math.max(0.05, seg.sourceEnd - seg.sourceStart);
    timeline.push({
      ...seg,
      kind: 'video',
      clipIndex: seg.clipIndex ?? 0,
      outputStart: Math.round(cursor * 1000) / 1000,
      outputEnd: Math.round((cursor + dur) * 1000) / 1000,
    });
    cursor += dur;
  }

  // 3. Optional 3.0s Animated Brand Outro Card
  if (
    settings.channelBranding?.outroEnabled &&
    (settings.channelBranding.channelName?.trim() ||
      settings.channelBranding.outroCta?.trim())
  ) {
    const outroDur = 3.0;
    timeline.push({
      id: 'seg-outro',
      kind: 'outro',
      clipIndex: 0,
      sourceStart: 0,
      sourceEnd: 0,
      outputStart: Math.round(cursor * 1000) / 1000,
      outputEnd: Math.round((cursor + outroDur) * 1000) / 1000,
      energy: 0,
      cardTitle: settings.channelBranding.channelName?.trim() || 'Thanks for Watching',
      cardSubtitle: settings.channelBranding.outroCta?.trim() || 'LIKE, SHARE & SUBSCRIBE',
    });
  }

  return timeline;
}

export function generateSfxCues(
  motionGraphics: MotionGraphicCue[],
  transitions: TransitionCue[],
  settings: DirectorSettings,
  segments?: SpeechSegment[]
): SfxCue[] {
  if (!settings.sfxEnabled) return [];

  const sfx: SfxCue[] = [];

  // Intro riser & Chapter whoosh SFX
  if (segments) {
    for (const seg of segments) {
      if (seg.kind === 'intro') {
        sfx.push({
          id: `sfx-intro-${sfx.length}`,
          type: 'riser',
          outputTime: 0.1,
          gain: 0.3,
        });
      } else if (seg.kind === 'chapter') {
        sfx.push({
          id: `sfx-ch-${sfx.length}`,
          type: 'whoosh',
          outputTime: Math.max(0, seg.outputStart),
          gain: 0.28,
        });
      } else if (seg.kind === 'outro') {
        sfx.push({
          id: `sfx-outro-${sfx.length}`,
          type: 'ding',
          outputTime: Math.max(0, seg.outputStart + 0.08),
          gain: 0.28,
        });
      }
    }
  }

  for (const mg of motionGraphics) {
    if (mg.type === 'hook-title') {
      sfx.push({
        id: `sfx-${sfx.length}`,
        type: 'riser',
        outputTime: Math.max(0, mg.outputStart - 0.08),
        gain: 0.24,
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
  settingsOrStyle?: Partial<DirectorSettings> | CaptionStyle,
  clipOffsetsSec?: number[]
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
          captionsEnabled: settingsOrStyle !== 'none',
        }
      : {
          ...defaultSettings,
          ...(baseEdl.directorSettings ?? {}),
          ...(settingsOrStyle ?? {}),
        };

  // Build structured timeline with optional Channel Intro & Auto Chapter Part Cards
  const structuredSegments = buildStructuredTimeline(
    baseEdl.segments,
    transcript,
    mergedSettings,
    clipOffsetsSec
  );

  const outputDurationSec =
    structuredSegments.length > 0
      ? structuredSegments[structuredSegments.length - 1].outputEnd
      : baseEdl.outputDurationSec;

  const effectiveCaptionStyle: CaptionStyle = mergedSettings.captionsEnabled
    ? mergedSettings.captionStyle === 'none'
      ? getDefaultCaptionStyle(mergedSettings.vibe)
      : mergedSettings.captionStyle
    : 'none';

  const maxChars =
    mergedSettings.captionWordsPerPhrase <= 2
      ? 16
      : mergedSettings.captionWordsPerPhrase >= 5
        ? 32
        : 26;
  const captions =
    transcript && mergedSettings.captionsEnabled
      ? buildOutputCaptionPhrases(
          transcript.words,
          structuredSegments,
          mergedSettings.captionWordsPerPhrase,
          maxChars,
          clipOffsetsSec
        )
      : [];

  const zoomCues = generateDirectorZoomCues(
    structuredSegments,
    captions,
    mergedSettings
  );
  const motionGraphics = generateMotionGraphicCues(
    captions,
    mergedSettings,
    outputDurationSec
  );
  const transitions = generateTransitionCues(structuredSegments, mergedSettings);
  const sfxCues = generateSfxCues(
    motionGraphics,
    transitions,
    mergedSettings,
    structuredSegments
  );

  const chapterCount = structuredSegments.filter(
    (s) => s.kind === 'chapter'
  ).length;
  const hasIntro = structuredSegments.some((s) => s.kind === 'intro');
  const wordCount = transcript?.words.length ?? 0;

  const parts: string[] = [];
  if (hasIntro) parts.push(`${mergedSettings.channelBranding.channelName} intro`);
  if (chapterCount > 0) parts.push(`${chapterCount} animated parts`);
  if (baseEdl.audioStats.silencesRemovedCount > 0) {
    parts.push(
      `cut ${baseEdl.audioStats.silencesRemovedCount} pauses (-${baseEdl.audioStats.timeSavedSec}s)`
    );
  }
  if (captions.length > 0 && effectiveCaptionStyle !== 'none') {
    parts.push(`${wordCount} animated words`);
  }
  if (mergedSettings.musicMood !== 'none') {
    parts.push(`${mergedSettings.musicMood} music`);
  }

  return {
    ...baseEdl,
    vibe: mergedSettings.vibe,
    aspectRatio: mergedSettings.aspectRatio,
    captionStyle: effectiveCaptionStyle,
    directorSettings: {
      ...mergedSettings,
      captionStyle: effectiveCaptionStyle,
    },
    outputDurationSec,
    segments: structuredSegments,
    captions,
    zoomCues,
    motionGraphics,
    sfxCues,
    transitions,
    brollCues: baseEdl.brollCues ?? [],
    transcriptWordCount: wordCount,
    summary: `Auto-edited: ${parts.join(', ')}.`,
  };
}
