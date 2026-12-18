import { describe, it, expect } from 'vitest';
import {
  estimateSubjectCenterFromRgba,
  evaluateReframeAtSourceTime,
  smoothReframeTrack,
} from '../smartReframe';
import { computeFocusCropRect } from '../edlUtils';

describe('Smart Face-Tracked Reframing', () => {
  it('localizes an off-center speaker on the right side of the frame', () => {
    const w = 160;
    const h = 90;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // Fill dark background
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 20;
      rgba[i * 4 + 1] = 24;
      rgba[i * 4 + 2] = 35;
      rgba[i * 4 + 3] = 255;
    }
    // Draw warm skin-tone face patch around x=115..140, y=15..45 (right side)
    for (let y = 15; y < 45; y++) {
      for (let x = 115; x < 140; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 210;
        rgba[idx + 1] = 160;
        rgba[idx + 2] = 130;
        rgba[idx + 3] = 255;
      }
    }

    const res = estimateSubjectCenterFromRgba(rgba, w, h);
    expect(res.confidence).toBeGreaterThan(0.15);
    expect(res.focusX).toBeGreaterThan(0.65);
  });

  it('smooths micro-jitter inside deadband and interpolates cleanly', () => {
    const smoothed = smoothReframeTrack([
      { sourceTime: 0, focusX: 0.5, focusY: 0.45, confidence: 0.8 },
      { sourceTime: 2, focusX: 0.51, focusY: 0.45, confidence: 0.8 }, // inside deadband -> holds 0.5
      { sourceTime: 4, focusX: 0.75, focusY: 0.45, confidence: 0.8 }, // real pan -> moves smoothly
    ]);

    expect(smoothed[1].focusX).toBe(0.5);
    expect(smoothed[2].focusX).toBeGreaterThan(0.55);
    expect(smoothed[2].focusX).toBeLessThan(0.75);

    const mid = evaluateReframeAtSourceTime(smoothed, 3);
    expect(mid.focusX).toBeGreaterThan(0.5);
    expect(mid.focusX).toBeLessThan(smoothed[2].focusX);
  });

  it('clamps focus crop rect so 16:9 -> 9:16 never exposes black borders', () => {
    // 1920x1080 cropped to 1080x1920 with speaker far right (focusX = 0.85)
    const rect = computeFocusCropRect(1920, 1080, 1080, 1920, 1.0, 0.85, 0.45);
    expect(rect.dx).toBeLessThanOrEqual(0);
    expect(rect.dx + rect.drawW).toBeGreaterThanOrEqual(1079.9);
    expect(rect.dy).toBeLessThanOrEqual(0);
    expect(rect.dy + rect.drawH).toBeGreaterThanOrEqual(1919.9);
  });
});
