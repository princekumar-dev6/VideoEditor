import type { CaptionStyle, DirectorSettings } from '../types/edl';

export interface FeedbackInterpretation {
  nextSettings: DirectorSettings;
  changes: string[];
  changelog: string;
  usedAlternateTake: boolean;
}

export interface FeedbackChip {
  id: string;
  label: string;
  prompt: string;
}

export const QUICK_FEEDBACK_CHIPS: FeedbackChip[] = [
  { id: 'less-zooms', label: 'Less zooms', prompt: 'less zooms' },
  { id: 'no-zooms', label: 'No zooms', prompt: 'no zooms' },
  { id: 'more-dynamic', label: 'More dynamic', prompt: 'more dynamic' },
  { id: 'calmer-music', label: 'Calmer music', prompt: 'calmer music' },
  { id: 'no-music', label: 'No music', prompt: 'no music' },
  { id: 'cinematic-look', label: 'Cinematic look', prompt: 'cinematic color' },
  { id: 'simpler-effects', label: 'Simpler effects', prompt: 'simpler effects' },
  { id: 'faster-cuts', label: 'Faster cuts', prompt: 'faster cuts' },
  {
    id: 'natural-pauses',
    label: 'Keep natural pauses',
    prompt: 'keep natural pauses',
  },
  { id: 'bigger-captions', label: 'Bigger captions', prompt: 'bigger captions' },
  { id: 'vertical', label: '9:16 Vertical', prompt: 'vertical 9:16' },
];

const CAPTION_ROTATION: CaptionStyle[] = [
  'bold-pop',
  'karaoke-pill',
  'clean-minimal',
  'neon-glow',
];

function clampScale(val: number): number {
  return Math.round(Math.max(0.75, Math.min(1.35, val)) * 100) / 100;
}

/**
 * Diff-aware natural-language feedback interpreter.
 * Preserves all previous DirectorSettings that the user didn't criticize,
 * applies targeted fixes, and returns a crisp 1-line changelog.
 */
export function interpretUserFeedback(
  current: DirectorSettings,
  feedbackText: string
): FeedbackInterpretation {
  const raw = feedbackText.trim();
  const text = raw.toLowerCase();
  const next: DirectorSettings = {
    ...current,
    variationSeed: current.variationSeed + 1,
  };
  const changes: string[] = [];

  if (text.length > 0) {
    // 1. Zoom controls
    if (
      /\b(no|remove|disable|stop|zero|without)\s+(the\s+)?zoom/.test(text) ||
      /\bturn off zoom/.test(text)
    ) {
      next.zoomIntensity = 'none';
      next.zoomFrequency = 'none';
      changes.push('removed all zooms');
    } else if (
      /\b(less|fewer|reduce|too many|too much|calm|subtle|dizzy|lower)\b.*\bzoom/.test(
        text
      ) ||
      /\bzoom.*\b(less|fewer|too much|too many|subtle|calm|down)/.test(text)
    ) {
      next.zoomFrequency =
        current.zoomFrequency === 'high'
          ? 'normal'
          : current.zoomFrequency === 'normal'
            ? 'low'
            : 'none';
      next.zoomIntensity =
        next.zoomFrequency === 'none'
          ? 'none'
          : current.zoomIntensity === 'dynamic'
            ? 'normal'
            : 'subtle';
      changes.push(
        next.zoomFrequency === 'none'
          ? 'removed remaining zooms'
          : 'reduced zoom frequency & intensity'
      );
    } else if (
      /\b(more|add|increase|stronger|bigger)\b.*\bzoom/.test(text) ||
      /\b(more dynamic|more energetic|more punchy|hype|exciting)\b/.test(text)
    ) {
      next.zoomIntensity = 'dynamic';
      next.zoomFrequency = 'high';
      next.vibe = 'energetic';
      changes.push('boosted dynamic punch-in zooms');
    }

    // 2. Cut pacing / silence removal
    if (
      /\b(don'?t cut|no cuts|uncut|keep all pauses|don'?t trim)\b/.test(text)
    ) {
      next.cutPacing = 'uncut';
      changes.push('kept original pacing with zero silence cuts');
    } else if (
      /\b(keep natural pauses|slower cuts|too choppy|too fast|less cuts|fewer cuts|breathing room|relaxed|podcast)\b/.test(
        text
      )
    ) {
      next.cutPacing = 'relaxed';
      changes.push('relaxed cuts to preserve natural pauses');
    } else if (
      /\b(faster cuts|tighter cuts|snappier|snappy|quicker|cut more silence|too slow)\b/.test(
        text
      )
    ) {
      next.cutPacing = 'tight';
      changes.push('tightened silence cuts for faster pacing');
    }

    // 3. Caption style & visibility
    if (
      /\b(no|remove|hide|disable|turn off)\s+(the\s+)?(captions?|subtitles?)\b/.test(
        text
      )
    ) {
      next.captionStyle = 'none';
      changes.push('turned captions off');
    } else if (
      /\b(minimal|clean|simple|subtle)\b.*\b(captions?|subtitles?|style|text)?/.test(
        text
      ) &&
      !text.includes('karaoke') &&
      !text.includes('neon') &&
      !text.includes('bold')
    ) {
      if (
        /\b(minimal|clean)\s+(captions?|subtitles?|style|look)/.test(text) ||
        text === 'minimal captions' ||
        text === 'simpler effects'
      ) {
        next.captionStyle = 'clean-minimal';
        changes.push('switched captions to Clean Minimal');
      }
    }

    if (/\b(karaoke|pill|highlight box)\b/.test(text)) {
      next.captionStyle = 'karaoke-pill';
      changes.push('switched captions to Karaoke Pill');
    } else if (/\b(neon|glow|cyber)\b/.test(text)) {
      next.captionStyle = 'neon-glow';
      changes.push('switched captions to Neon Glow');
    } else if (/\b(bold pop|hormozi|bold captions|viral captions)\b/.test(text)) {
      next.captionStyle = 'bold-pop';
      changes.push('switched captions to Bold Pop');
    }

    // 4. Caption size
    if (
      /\b(bigger|larger|increase|huge|boost)\b.*\b(captions?|subtitles?|text|font)\b/.test(
        text
      ) ||
      /\b(captions?|subtitles?|text|font)\b.*\b(bigger|larger|too small|hard to read)\b/.test(
        text
      )
    ) {
      next.captionScale = clampScale(current.captionScale + 0.18);
      if (next.captionStyle === 'none') next.captionStyle = 'bold-pop';
      changes.push(
        `increased caption size (${Math.round(next.captionScale * 100)}%)`
      );
    } else if (
      /\b(smaller|tiny|reduce|shrink|decrease)\b.*\b(captions?|subtitles?|text|font)\b/.test(
        text
      ) ||
      /\b(captions?|subtitles?|text|font)\b.*\b(smaller|too big|too large)\b/.test(
        text
      )
    ) {
      next.captionScale = clampScale(current.captionScale - 0.16);
      changes.push(
        `reduced caption size (${Math.round(next.captionScale * 100)}%)`
      );
    }

    // 5. Caption position
    if (/\b(center|centered|middle)\b.*\b(captions?|subtitles?|text)?/.test(text)) {
      next.captionPosition = 'center';
      changes.push('moved captions to center');
    } else if (
      /\b(higher|top|upper|move up)\b.*\b(captions?|subtitles?|text)?/.test(text)
    ) {
      next.captionPosition = 'upper';
      changes.push('moved captions higher');
    } else if (
      /\b(lower|bottom|move down)\b.*\b(captions?|subtitles?|text)?/.test(text)
    ) {
      next.captionPosition = 'lower';
      changes.push('placed captions in lower safe zone');
    }

    // 6. Caption phrase density
    if (
      /\b(fewer words|shorter caption|1-2 words|two words|one word|less words)\b/.test(
        text
      )
    ) {
      next.captionWordsPerPhrase = 2;
      changes.push('shortened captions to 2 words per beat');
    } else if (/\b(more words|longer lines|longer caption|full sentence)\b/.test(text)) {
      next.captionWordsPerPhrase = 5;
      changes.push('expanded captions to up to 5 words per line');
    }

    // 7. Aspect ratio
    if (/\b(9:16|vertical|reels|shorts|tiktok)\b/.test(text)) {
      next.aspectRatio = '9:16';
      changes.push('reframed output to 9:16 vertical');
    } else if (/\b(16:9|horizontal|landscape|wide)\b/.test(text)) {
      next.aspectRatio = '16:9';
      changes.push('reframed output to 16:9 widescreen');
    } else if (/\b(1:1|square)\b/.test(text)) {
      next.aspectRatio = '1:1';
      changes.push('reframed output to 1:1 square');
    }

    // 8. Audio Library (Music & SFX)
    if (
      /\b(no|remove|disable|mute|turn off|without)\s+(the\s+)?(music|background music|track|song)\b/.test(
        text
      )
    ) {
      next.musicMood = 'none';
      changes.push('removed background music');
    } else if (/\b(calmer|chill|relaxing|soft|lo-?fi)\b.*\bmusic\b/.test(text) || /\blo-?fi\b/.test(text)) {
      next.musicMood = 'lofi';
      next.musicVolume = 0.18;
      changes.push('switched to calmer Lo-Fi music');
    } else if (/\b(upbeat|energetic|hype|happy|fast)\b.*\bmusic\b/.test(text)) {
      next.musicMood = 'upbeat';
      next.musicVolume = 0.25;
      changes.push('switched to Upbeat Pulse music');
    } else if (/\b(cinematic|epic|dramatic)\b.*\bmusic\b/.test(text)) {
      next.musicMood = 'cinematic';
      next.musicVolume = 0.22;
      changes.push('switched to Cinematic Pad music');
    } else if (/\b(tech|modern|explainer)\b.*\bmusic\b/.test(text)) {
      next.musicMood = 'tech';
      next.musicVolume = 0.22;
      changes.push('switched to Tech Explainer music');
    } else if (/\b(corporate|studio)\b.*\bmusic\b/.test(text)) {
      next.musicMood = 'corporate';
      next.musicVolume = 0.2;
      changes.push('switched to Minimal Studio music');
    }

    if (/\b(quieter|lower|softer)\b.*\bmusic\b/.test(text)) {
      next.musicVolume = Math.max(0.08, Math.round((current.musicVolume - 0.08) * 100) / 100);
      changes.push('lowered background music volume');
    } else if (/\b(louder|boost|more)\b.*\bmusic\b/.test(text)) {
      next.musicVolume = Math.min(0.4, Math.round((current.musicVolume + 0.08) * 100) / 100);
      if (next.musicMood === 'none') next.musicMood = 'lofi';
      changes.push('boosted background music volume');
    }

    if (/\b(no|remove|disable|turn off)\s+(the\s+)?(sfx|sound effects?)\b/.test(text)) {
      next.sfxEnabled = false;
      changes.push('disabled sound effects');
    }

    // 9. Color Grading
    if (/\b(cinematic)\s+(color|look|grade|filter)\b/.test(text)) {
      next.colorGrade = 'cinematic';
      changes.push('applied Cinematic color grade');
    } else if (/\b(warm)\s+(color|look|grade|filter|tone)\b/.test(text)) {
      next.colorGrade = 'warm';
      changes.push('applied Warm creator color grade');
    } else if (/\b(vibrant|colorful|punchy color)\b/.test(text)) {
      next.colorGrade = 'vibrant';
      changes.push('applied Vibrant color grade');
    } else if (/\b(natural|no filter|original color|reset color)\b/.test(text)) {
      next.colorGrade = 'natural';
      changes.push('reset color to Natural');
    }

    // 10. Motion Graphics & Visual Effects
    if (
      /\b(no|remove|disable|hide)\s+(the\s+)?(motion graphics?|popups?|cards?|overlays?|graphics?)\b/.test(
        text
      ) ||
      /\bsimpler effects\b/.test(text)
    ) {
      next.motionGraphicsEnabled = false;
      next.transitionsEnabled = false;
      changes.push('simplified effects & disabled motion graphic popups');
    } else if (/\b(more|add|enable)\s+(motion graphics?|popups?|effects?)\b/.test(text)) {
      next.motionGraphicsEnabled = true;
      next.transitionsEnabled = true;
      changes.push('enabled motion graphics & smooth transitions');
    }

    if (/\b(hide|remove|no)\s+(the\s+)?progress bar\b/.test(text)) {
      next.progressBarEnabled = false;
      changes.push('hid top retention progress bar');
    }

    // 11. Screen Studio Mode & Wallpapers
    if (/\b(disable|remove|turn off|no)\s+(the\s+)?screen studio\b/.test(text)) {
      next.screenStudio = { ...current.screenStudio, enabled: false };
      changes.push('disabled Screen Studio wallpaper frame');
    } else if (/\b(enable|add|turn on|use)\s+(the\s+)?screen studio\b/.test(text) || text.includes('screen studio')) {
      next.screenStudio = { ...current.screenStudio, enabled: true };
      changes.push('enabled Screen Studio Mode');
    }

    if (/\b(sunset)\s+(wallpaper|background|frame)\b/.test(text)) {
      next.screenStudio = { ...(next.screenStudio ?? current.screenStudio), enabled: true, wallpaper: 'sunset-mesh' };
      changes.push('switched Screen Studio wallpaper to Sunset Mesh');
    } else if (/\b(ocean|blue)\s+(wallpaper|background|frame)\b/.test(text)) {
      next.screenStudio = { ...(next.screenStudio ?? current.screenStudio), enabled: true, wallpaper: 'ocean-glass' };
      changes.push('switched Screen Studio wallpaper to Ocean Glass');
    } else if (/\b(emerald|green)\s+(wallpaper|background|frame)\b/.test(text)) {
      next.screenStudio = { ...(next.screenStudio ?? current.screenStudio), enabled: true, wallpaper: 'emerald-glow' };
      changes.push('switched Screen Studio wallpaper to Emerald Dev');
    } else if (/\b(midnight|dark)\s+(wallpaper|background|frame)\b/.test(text)) {
      next.screenStudio = { ...(next.screenStudio ?? current.screenStudio), enabled: true, wallpaper: 'midnight-slate' };
      changes.push('switched Screen Studio wallpaper to Midnight Dark');
    } else if (/\b(blurred|blur)\s+(wallpaper|background|frame)\b/.test(text)) {
      next.screenStudio = { ...(next.screenStudio ?? current.screenStudio), enabled: true, wallpaper: 'blurred-video' };
      changes.push('switched Screen Studio wallpaper to Blurred Video');
    }

    // 12. Filler Words & Bad Retakes
    if (/\b(keep|don'?t remove|disable)\s+(the\s+)?(fillers?|filler words?)\b/.test(text)) {
      next.removeFillersEnabled = false;
      changes.push('kept filler words intact');
    } else if (/\b(remove|cut|strip)\s+(the\s+)?(fillers?|filler words?|ums?|uhs?)\b/.test(text)) {
      next.removeFillersEnabled = true;
      changes.push('auto-removed filler words');
    }

    if (/\b(keep|don'?t remove|disable)\s+(the\s+)?(retakes?|bad takes?)\b/.test(text)) {
      next.removeRetakesEnabled = false;
      changes.push('kept repeated retakes intact');
    } else if (/\b(remove|cut)\s+(the\s+)?(retakes?|bad takes?|mistakes?)\b/.test(text)) {
      next.removeRetakesEnabled = true;
      changes.push('auto-removed repeated bad retakes');
    }
  }

  // Fallback: one-click Regenerate (or unrecognized creative request) -> fresh alternate take
  if (changes.length === 0) {
    const currentIdx = CAPTION_ROTATION.indexOf(
      current.captionStyle === 'none' ? 'bold-pop' : current.captionStyle
    );
    const nextStyle =
      CAPTION_ROTATION[(currentIdx + 1) % CAPTION_ROTATION.length];
    next.captionStyle = nextStyle;

    // Cycle zoom feel cleanly
    if (current.zoomFrequency === 'high') {
      next.zoomFrequency = 'normal';
      next.zoomIntensity = 'subtle';
    } else if (current.zoomFrequency === 'none') {
      next.zoomFrequency = 'low';
      next.zoomIntensity = 'subtle';
    } else {
      next.zoomFrequency = 'high';
      next.zoomIntensity = 'dynamic';
    }

    const altSummary = `Generated fresh alternate take: switched captions to ${nextStyle} and adjusted zoom rhythm.`;
    return {
      nextSettings: next,
      changes: [`switched captions to ${nextStyle}`, 'adjusted zoom rhythm'],
      changelog: altSummary,
      usedAlternateTake: true,
    };
  }

  const formatted =
    changes[0].charAt(0).toUpperCase() +
    changes[0].slice(1) +
    (changes.length > 1 ? `, ${changes.slice(1).join(', ')}` : '') +
    '.';

  return {
    nextSettings: next,
    changes,
    changelog: formatted,
    usedAlternateTake: false,
  };
}
