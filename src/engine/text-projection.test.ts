import { describe, expect, it } from 'vitest';
import { fromNumber, shift } from './dyadic';
import { homeCamera } from './camera';
import type { WorldElement } from './document';
import { flattenVisibleCurve, projectTextOutlines } from './text-projection';
import { textBaseline, type TextOutline } from './text-outlines';

const record = { x: fromNumber(0), y: fromNumber(0), e: 0 } as WorldElement;
const box = (x1: number, y1: number, x2: number, y2: number, reverse = false) => {
  const points = [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];
  if (reverse) points.reverse();
  return points.map((p, i) => ({ points: [p, points[(i + 1) % points.length]] }));
};
const outline: TextOutline = { complete: true, glyphs: [{ contours: [box(0, 0, 10, 10), box(3, 3, 7, 7, true)] }] };
const view = { width: 800, height: 600 };

describe('glyph projection', () => {
  it('matches the SDK baseline metrics rather than blindly using font ascent', () => {
    expect(textBaseline({ fontFamily: 2, fontSize: 20, lineHeight: 1.15 })).toBeCloseTo(16.900390625);
    expect(textBaseline({ fontFamily: 5, fontSize: 20, lineHeight: 1.25 })).toBeCloseTo(17.62);
  });
  it('clips a filled glyph stroke at 20000 levels into bounded viewport coordinates', () => {
    const paths = projectTextOutlines(outline, record, { ...homeCamera(), x: fromNumber(1), y: fromNumber(1), e: -20000 }, view);
    expect(paths).toHaveLength(1);
    expect(paths[0]).not.toMatch(/NaN|Infinity/);
    const numbers = paths[0].match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    expect(numbers.every(n => n >= -1 && n <= 801)).toBe(true);
    expect((paths[0].match(/M/g) ?? []).length).toBe(1);
  });
  it('retains the oppositely wound hole contour instead of filling the entire letter box', () => {
    const paths = projectTextOutlines(outline, record, { ...homeCamera(), x: fromNumber(5), y: fromNumber(5), e: -1200 }, view);
    expect(paths).toHaveLength(1);
    expect((paths[0].match(/M/g) ?? []).length).toBe(2);
    const contours = paths[0].split('Z').filter(Boolean).map(p => p.match(/-?\d+(?:\.\d+)?/g)!.map(Number));
    const area = (p: number[]) => p.reduce((sum, _, i) => i % 2 ? sum : sum + p[i] * p[(i + 3) % p.length] - p[i + 1] * p[(i + 2) % p.length], 0);
    expect(Math.sign(area(contours[0]))).toBe(-Math.sign(area(contours[1])));
  });
  it('adaptively subdivides a visible quadratic curve and preserves exact endpoints', () => {
    const points = [[-10, 0], [0, 20], [10, 0]].map(([x, y]) => ({ x: fromNumber(x), y: fromNumber(y) }));
    const flat = flattenVisibleCurve(points, [-20, -20, 20, 20], 0.01, { remaining: 10000 });
    expect(flat.length).toBeGreaterThan(16);
    expect(flat[0]).toEqual(points[0]); expect(flat.at(-1)).toEqual(points[2]);
  });
  it('does not spend subdivision budget on a curve wholly outside the viewport', () => {
    const huge = shift(fromNumber(1), 1200);
    const points = [1, 2, 3].map(y => ({ x: huge, y: fromNumber(y) }));
    expect(flattenVisibleCurve(points, [-10, -10, 10, 10], 0.1, { remaining: 1 })).toEqual([points[0], points[2]]);
  });
  it('reports budget exhaustion instead of silently discarding text', () => {
    const points = [[-10, 0], [0, 20], [10, 0]].map(([x, y]) => ({ x: fromNumber(x), y: fromNumber(y) }));
    expect(() => flattenVisibleCurve(points, [-20, -20, 20, 20], 0.01, { remaining: 1 })).toThrow('preservado');
  });
});
