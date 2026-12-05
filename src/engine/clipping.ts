import { add, sub, mul, neg, compare, fromNumber, ratio, type Dyadic } from './dyadic';
export interface ExactPoint { x: Dyadic; y: Dyadic }
interface Fraction { n: Dyadic; d: Dyadic }
const zero = fromNumber(0), one = fromNumber(1);
const fraction = (n: Dyadic, d: Dyadic): Fraction => d.n < 0n ? { n: neg(n), d: neg(d) } : { n, d };
const cmp = (a: Fraction, b: Fraction) => compare(mul(a.n, b.d), mul(b.n, a.d));
/** Liang–Barsky with exact fraction comparisons and cancellation BEFORE conversion.
 * Even endpoints at ±2^20000 can produce an ordinary finite viewport segment.
 */
export function clipSegment(a: ExactPoint, b: ExactPoint, box: [number, number, number, number]): [number, number, number, number] | null {
  let lo: Fraction = { n: zero, d: one }, hi: Fraction = { n: one, d: one };
  const dx = sub(b.x, a.x), dy = sub(b.y, a.y);
  const p = [neg(dx), dx, neg(dy), dy];
  const q = [sub(a.x, fromNumber(box[0])), sub(fromNumber(box[2]), a.x), sub(a.y, fromNumber(box[1])), sub(fromNumber(box[3]), a.y)];
  for (let i = 0; i < 4; i++) {
    if (!p[i].n) { if (q[i].n < 0n) return null; continue; }
    const r = fraction(q[i], p[i]);
    if (p[i].n < 0n) { if (cmp(r, hi) > 0) return null; if (cmp(r, lo) > 0) lo = r; }
    else { if (cmp(r, lo) < 0) return null; if (cmp(r, hi) < 0) hi = r; }
  }
  const at = (v: Dyadic, d: Dyadic, t: Fraction) => ratio(add(mul(v, t.d), mul(d, t.n)), t.d);
  return [at(a.x, dx, lo), at(a.y, dy, lo), at(a.x, dx, hi), at(a.y, dy, hi)];
}

/** Sutherland–Hodgman in homogeneous exact coordinates. Intersections may be
 * rational, so retain their denominators until the final viewport conversion. */
export function clipPolygon(points: ExactPoint[], box: [number, number, number, number]): [number, number][] {
  type H = ExactPoint & { w: Dyadic };
  let polygon: H[] = points.map(p => ({ ...p, w: one }));
  const sides: [keyof ExactPoint, number, number][] = [['x', box[0], -1], ['x', box[2], 1], ['y', box[1], -1], ['y', box[3], 1]];
  for (const [axis, bound, sign] of sides) {
    const value = (p: H) => { const d = sub(p[axis], mul(fromNumber(bound), p.w)); return sign < 0 ? neg(d) : d; };
    const output: H[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const fa = value(a), fb = value(b);
      const insideA = fa.n <= 0n, insideB = fb.n <= 0n;
      if (insideA) output.push(a);
      if (insideA !== insideB) {
        const p = { x: sub(mul(fb, a.x), mul(fa, b.x)), y: sub(mul(fb, a.y), mul(fa, b.y)), w: sub(mul(fb, a.w), mul(fa, b.w)) };
        if (p.w.n < 0n) { p.x = neg(p.x); p.y = neg(p.y); p.w = neg(p.w); }
        if (p.w.n) output.push(p);
      }
    }
    polygon = output;
    if (!polygon.length) break;
  }
  return polygon.map(p => [ratio(p.x, p.w), ratio(p.y, p.w)]);
}
