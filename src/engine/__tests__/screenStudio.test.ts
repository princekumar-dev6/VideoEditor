import { describe, it, expect } from 'vitest';
import {
  computeScreenStudioWindowRect,
  evaluateFocalZoomAtTime,
} from '../screenStudioRenderer';
import { createDefaultDirectorSettings } from '../aiDirector';
import { interpretUserFeedback } from '../feedbackEngine';

describe('Screen Studio Mode & Click-to-Zoom Targets', () => {
  it('smoothly zooms into a clicked focal target and returns to 1.0x outside the cue', () => {
    const targets = [
      {
        id: 'zt-1',
        outputStart: 5.0,
        outputEnd: 8.4,
        focusX: 0.25,
        focusY: 0.72,
        zoom: 1.75,
      },
    ];

    const before = evaluateFocalZoomAtTime(targets, [], 2.0);
    expect(before.zoom).toBe(1.0);
    expect(before.focusX).toBe(0.5);
    expect(before.activeTargetId).toBeNull();

    // Midpoint of cue -> full 1.75x centered on clicked (0.25, 0.72)
    const mid = evaluateFocalZoomAtTime(targets, [], 6.7);
    expect(mid.zoom).toBeCloseTo(1.75, 2);
    expect(mid.focusX).toBeCloseTo(0.25, 2);
    expect(mid.focusY).toBeCloseTo(0.72, 2);
    expect(mid.activeTargetId).toBe('zt-1');

    // Ramp-in -> smoothly between 1.0 and 1.75
    const ramp = evaluateFocalZoomAtTime(targets, [], 5.3);
    expect(ramp.zoom).toBeGreaterThan(1.0);
    expect(ramp.zoom).toBeLessThan(1.75);
  });

  it('computes a centered inset Screen Studio window rect respecting padding & macOS bar', () => {
    const rect = computeScreenStudioWindowRect(1920, 1080, 1920, 1080, 0.08, 32);
    expect(rect.x).toBeGreaterThan(100);
    expect(rect.y).toBeGreaterThan(50);
    expect(rect.videoY).toBe(rect.y + 32);
    expect(rect.x + rect.w).toBeLessThan(1920);
    expect(rect.y + rect.h).toBeLessThan(1080);
  });

  it('interprets natural-language Screen Studio feedback commands', () => {
    const v1 = createDefaultDirectorSettings('auto', '16:9');
    const v2 = interpretUserFeedback(v1, 'enable screen studio with sunset wallpaper');
    expect(v2.nextSettings.screenStudio.enabled).toBe(true);
    expect(v2.nextSettings.screenStudio.wallpaper).toBe('sunset-mesh');

    const v3 = interpretUserFeedback(v2.nextSettings, 'disable screen studio');
    expect(v3.nextSettings.screenStudio.enabled).toBe(false);
  });
});
