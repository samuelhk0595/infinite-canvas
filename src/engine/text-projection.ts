import { add, sub, shift, fromNumber, toNumber, compare, type Dyadic } from './dyadic';
import type { Camera, Viewport } from './camera';
import type { WorldElement } from './document';
import { clipPolygon, type ExactPoint } from './clipping';
import type { OutlineSegment, TextOutline, GlyphOutline } from './text-outlines';

type Box = [number, number, number, number];
type ExactBox = [Dyadic, Dyadic, Dyadic, Dyadic];
interface GlyphNode { bounds: ExactBox; glyph?: GlyphOutline; children?: GlyphNode[] }
const glyphIndexes = new WeakMap<TextOutline, GlyphNode | null>();
const nativePoints = new WeakMap<{ x: number; y: number }, ExactPoint>();
function exact(p: { x: number; y: number }): ExactPoint {
  let result = nativePoints.get(p);
  if (!result) { result = { x: fromNumber(p.x), y: fromNumber(p.y) }; nativePoints.set(p, result); }
  return result;
}
function glyphIndex(outline: TextOutline): GlyphNode | null {
  if (glyphIndexes.has(outline)) return glyphIndexes.get(outline)!;
  let nodes: GlyphNode[] = [];
  for (const glyph of outline.glyphs) {
    const bounds: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const contour of glyph.contours) for (const segment of contour) for (const p of segment.points) {
      bounds[0] = Math.min(bounds[0], p.x); bounds[1] = Math.min(bounds[1], p.y);
      bounds[2] = Math.max(bounds[2], p.x); bounds[3] = Math.max(bounds[3], p.y);
    }
    if (bounds.every(Number.isFinite)) nodes.push({ bounds: bounds.map(fromNumber) as ExactBox, glyph });
  }
  while (nodes.length > 1) {
    const next: GlyphNode[] = [];
    for (let i = 0; i < nodes.length; i += 2) {
      const a = nodes[i], b = nodes[i + 1];
      if (!b) { next.push(a); continue; }
      next.push({ bounds: a.bounds.map((v, j) => (compare(v, b.bounds[j]) < 0) === (j < 2) ? v : b.bounds[j]) as ExactBox, children: [a, b] });
    }
    nodes = next;
  }
  const root = nodes[0] ?? null; glyphIndexes.set(outline, root); return root;
}
function* visibleGlyphs(outline: TextOutline, box: ExactBox): Generator<GlyphOutline> {
  const root = glyphIndex(outline); if (!root) return;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!, b = node.bounds;
    if (compare(b[2], box[0]) < 0 || compare(b[0], box[2]) > 0 || compare(b[3], box[1]) < 0 || compare(b[1], box[3]) > 0) continue;
    if (node.glyph) yield node.glyph;
    else if (node.children) stack.push(node.children[1], node.children[0]);
  }
}
const mid = (a: ExactPoint, b: ExactPoint): ExactPoint => ({ x: shift(add(a.x, b.x), -1), y: shift(add(a.y, b.y), -1) });
function split(points: ExactPoint[]): [ExactPoint[], ExactPoint[]] {
  const left = [points[0]], right = [points.at(-1)!];
  let level = points;
  while (level.length > 1) {
    level = level.slice(0, -1).map((p, i) => mid(p, level[i + 1]));
    left.push(level[0]); right.unshift(level.at(-1)!);
  }
  return [left, right];
}
function flatOrOutside(points: ExactPoint[], box: Box, tolerance: number): boolean {
  if (points.length === 2) return true;
  const ps = points.map(p => [toNumber(p.x), toNumber(p.y)]);
  const xs = ps.map(p => p[0]), ys = ps.map(p => p[1]);
  // Replacing a curve wholly in an outside half-plane by its chord cannot
  // change winding inside the viewport. Do not discard the chord (enclosing fills!).
  if (Math.max(...xs) < box[0] || Math.min(...xs) > box[2] || Math.max(...ys) < box[1] || Math.min(...ys) > box[3]) return true;
  if (!ps.every(p => p.every(Number.isFinite))) return false;
  const a = ps[0], b = ps.at(-1)!;
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  if (!Number.isFinite(length)) return false;
  // Distance to the segment, not merely its infinite supporting line: this
  // also catches cusps and collinear control points that overshoot the chord.
  return ps.slice(1, -1).every(p => {
    if (!length) return Math.hypot(p[0] - a[0], p[1] - a[1]) <= tolerance;
    const along = (p[0] - a[0]) * (dx / length) + (p[1] - a[1]) * (dy / length);
    if (along < 0) return Math.hypot(p[0] - a[0], p[1] - a[1]) <= tolerance;
    if (along > length) return Math.hypot(p[0] - b[0], p[1] - b[1]) <= tolerance;
    return Math.abs((p[0] - a[0]) * (dy / length) - (p[1] - a[1]) * (dx / length)) <= tolerance;
  });
}
export function flattenVisibleCurve(points: ExactPoint[], box: Box, tolerance: number, budget: { remaining: number }): ExactPoint[] {
  const output = [points[0]];
  const stack = [points];
  while (stack.length) {
    if (--budget.remaining < 0) throw new Error('Este contorno de texto excedeu o orçamento de renderização. Afaste um pouco o zoom; o texto original foi preservado.');
    const curve = stack.pop()!;
    if (flatOrOutside(curve, box, tolerance)) output.push(curve.at(-1)!);
    else { const [left, right] = split(curve); stack.push(right, left); }
  }
  return output;
}
/** Project native glyph outlines, subtracting the camera in exact arithmetic and
 * clipping BEFORE conversion to SVG doubles. No huge fonts, transforms, or boxes. */
export function projectTextOutlines(outline: TextOutline, record: WorldElement, camera: Camera, view: Viewport): string[] {
  const origin = { x: shift(sub(record.x, camera.x), -camera.e), y: shift(sub(record.y, camera.y), -camera.e) };
  const e = record.e - camera.e;
  const point = (p: { x: number; y: number }): ExactPoint => { const native = exact(p); return { x: add(origin.x, shift(native.x, e)), y: add(origin.y, shift(native.y, e)) }; };
  const box: Box = [-view.width / (2 * camera.z) - 1, -view.height / (2 * camera.z) - 1, view.width / (2 * camera.z) + 1, view.height / (2 * camera.z) + 1];
  const format = (n: number) => Number(n.toFixed(4));
  const budget = { remaining: 100_000 };
  const path = (segments: OutlineSegment[]): string => {
    const vertices: ExactPoint[] = [];
    for (const segment of segments) {
      const flat = flattenVisibleCurve(segment.points.map(point), box, 0.15 / camera.z, budget);
      vertices.push(...flat.slice(0, -1));
    }
    const clipped = clipPolygon(vertices, box);
    if (clipped.length < 3) return '';
    return `${clipped.map(([x, y], i) => `${i ? 'L' : 'M'}${format(x * camera.z + view.width / 2)} ${format(y * camera.z + view.height / 2)}`).join('')}Z`;
  };
  const localOrigin = { x: shift(sub(camera.x, record.x), -record.e), y: shift(sub(camera.y, record.y), -record.e) };
  const nativeView = box.map((v, i) => add(i % 2 ? localOrigin.y : localOrigin.x, shift(fromNumber(v), -e))) as ExactBox;
  // Cull only complete glyph hulls. Keep every contour/edge of a surviving
  // glyph, preserving winding, holes and fills enclosing the entire viewport.
  return [...visibleGlyphs(outline, nativeView)].map(glyph => glyph.contours.map(path).join('')).filter(Boolean);
}
