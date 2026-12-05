import type { ExcalidrawImageElement } from '@excalidraw/excalidraw/element/types';
import { add, sub, mul, shift, fromNumber, ratio, toNumber, magnitudeExponent, neg, ZERO, type Dyadic } from './dyadic';
import type { Camera, Viewport } from './camera';
import type { WorldElement } from './document';
import { clipHomogeneousPolygon, clipHomogeneousToBox, clipHalfPlane, type HomogeneousPoint as H } from './clipping';

export function imageCornerRadius(el: ExcalidrawImageElement): number {
  const proportional = Math.min(el.width, el.height) / 4;
  if (el.roundness?.type === 1 || el.roundness?.type === 2) return proportional;
  return el.roundness?.type === 3 ? Math.max(0, Math.min(proportional, el.roundness.value ?? 32)) : 0;
}
const midpoint = (a: H, b: H): H => ({ x: shift(add(a.x, b.x), -1), y: shift(add(a.y, b.y), -1), w: shift(add(a.w, b.w), -1) });
function flattenCircle(points: H[], box: number[], tolerance: number, budget: { remaining: number }): H[] {
  const code = (x: number, y: number) => (x < box[0] ? 1 : x > box[2] ? 2 : 0) | (y < box[1] ? 4 : y > box[3] ? 8 : 0);
  const output = [points[0]], codes = [code(ratio(points[0].x, points[0].w), ratio(points[0].y, points[0].w))], stack = [points];
  const append = (point: H, outcode: number) => {
    // A chain wholly in one outside half-plane has no viewport winding. Collapse
    // its middle vertices without discarding the chord needed for enclosing fills.
    while (output.length >= 2 && (codes.at(-1)! & codes.at(-2)! & outcode)) { output.pop(); codes.pop(); }
    output.push(point); codes.push(outcode);
  };
  while (stack.length) {
    if (--budget.remaining < 0) throw new Error('Contorno arredondado acima do orçamento; afaste um pouco o zoom. O original foi preservado.');
    const [a, control, b] = stack.pop()!;
    const xs = [a, control, b].map(p => ratio(p.x, p.w)), ys = [a, control, b].map(p => ratio(p.y, p.w));
    let flat = Math.max(...xs) < box[0] || Math.min(...xs) > box[2] || Math.max(...ys) < box[1] || Math.min(...ys) > box[3];
    if (!flat) {
      // Exact cancellation in the cross product avoids huge-coordinate rounding
      // turning an almost straight arc into a false bend. These are circular
      // quadratics: the tangent control projects between the chord's endpoints.
      const dx = sub(mul(b.x, a.w), mul(a.x, b.w)), dy = sub(mul(b.y, a.w), mul(a.y, b.w));
      const px = sub(mul(control.x, a.w), mul(a.x, control.w)), py = sub(mul(control.y, a.w), mul(a.y, control.w));
      const exponent = Math.max(magnitudeExponent(dx), magnitudeExponent(dy));
      if (!Number.isFinite(exponent)) flat = true;
      else {
        const cross = sub(mul(dx, py), mul(dy, px));
        const distance = Math.abs(ratio(cross, shift(mul(a.w, control.w), exponent))) / Math.hypot(toNumber(dx, exponent), toNumber(dy, exponent));
        flat = distance <= tolerance;
      }
    }
    if (flat) append(b, code(xs[2], ys[2]));
    else { const left = midpoint(a, control), right = midpoint(control, b), center = midpoint(left, right); stack.push([center, right, b], [a, left, center]); }
  }
  return output;
}
/** Exact rational quarter-circles (weights 1,1,2), not a cubic approximation.
 * The rational parameterization reaches the 3-4-5 circle point at t=1/2. */
export function imagePolygon(record: WorldElement, camera: Camera, view: Viewport): { x: number; y: number }[] {
  const el = record.element;
  if (el.type !== 'image') throw new Error('Expected image.');
  const width = fromNumber(el.width), height = fromNumber(el.height), cx = shift(width, -1), cy = shift(height, -1);
  const cos = fromNumber(Math.cos(el.angle)), sin = fromNumber(Math.sin(el.angle)), one = fromNumber(1), two = fromNumber(2);
  const p = (x: Dyadic, y: Dyadic, w = one): H => ({ x, y, w });
  const project = (point: H): H => {
    const dx = sub(point.x, mul(cx, point.w)), dy = sub(point.y, mul(cy, point.w));
    const x = add(mul(cx, point.w), sub(mul(dx, cos), mul(dy, sin))), y = add(mul(cy, point.w), add(mul(dx, sin), mul(dy, cos)));
    return { x: shift(add(mul(sub(record.x, camera.x), point.w), shift(x, record.e)), -camera.e), y: shift(add(mul(sub(record.y, camera.y), point.w), shift(y, record.e)), -camera.e), w: point.w };
  };
  const box: [number, number, number, number] = [-view.width / (2 * camera.z), -view.height / (2 * camera.z), view.width / (2 * camera.z), view.height / (2 * camera.z)];
  const radius = imageCornerRadius(el);
  let vertices: H[];
  if (!radius) vertices = [p(ZERO, ZERO), p(width, ZERO), p(width, height), p(ZERO, height)].map(project);
  else {
    const r = fromNumber(radius), wr = sub(width, r), hr = sub(height, r), double = (n: Dyadic) => shift(n, 1);
    const base = clipHomogeneousToBox([p(ZERO, ZERO), p(width, ZERO), p(width, height), p(ZERO, height)].map(project), box);
    if (!base.length) return [];
    // At extreme scale a circle is locally flat to much less than a pixel. Form
    // C = cx²+cy²-r² EXACTLY before conversion, so even an exact boundary anchor
    // retains its correct half-plane. This avoids thousands of subdivisions.
    const planes: [Dyadic, Dyadic, Dyadic][] = [];
    let locallyFlat = true;
    const scaledRadius = shift(r, record.e - camera.e), radiusSquared = mul(mul(scaledRadius, scaledRadius), add(mul(cos, cos), mul(sin, sin)));
    const cornerSpecs: [Dyadic, Dyadic, number, number][] = [[r, r, 1, 1], [wr, r, -1, 1], [wr, hr, -1, -1], [r, hr, 1, -1]];
    for (const [x, y, sx, sy] of cornerSpecs) {
      const center = project(p(x, y)), signX = fromNumber(sx), signY = fromNumber(sy);
      const ax = mul(signX, cos), ay = mul(signX, sin), bx = mul(signY, neg(sin)), by = mul(signY, cos);
      const quarter = clipHalfPlane(clipHalfPlane(base, ax, ay, neg(add(mul(ax, center.x), mul(ay, center.y)))), bx, by, neg(add(mul(bx, center.x), mul(by, center.y))));
      if (!quarter.length) continue;
      const exponent = Math.max(magnitudeExponent(center.x), magnitudeExponent(center.y));
      const errorBound = Number.isFinite(exponent) ? toNumber(shift(fromNumber(box[2] ** 2 + box[3] ** 2), -exponent - 1)) : Infinity;
      if (errorBound > .05 / camera.z) { locallyFlat = false; break; }
      planes.push([neg(double(center.x)), neg(double(center.y)), sub(add(mul(center.x, center.x), mul(center.y, center.y)), radiusSquared)]);
    }
    if (locallyFlat) {
      let clipped = base; for (const plane of planes) clipped = clipHalfPlane(clipped, ...plane);
      return clipped.map(p => ({ x: ratio(p.x, p.w) * camera.z + view.width / 2, y: ratio(p.y, p.w) * camera.z + view.height / 2 }));
    }
    const arcs = [
      [p(ZERO, r), p(ZERO, ZERO), p(double(r), ZERO, two)],
      [p(wr, ZERO), p(width, ZERO), p(double(width), double(r), two)],
      [p(width, hr), p(width, height), p(double(wr), double(height), two)],
      [p(r, height), p(ZERO, height), p(ZERO, double(hr), two)],
    ];
    const budget = { remaining: 100_000 };
    vertices = arcs.flatMap(arc => flattenCircle(arc.map(project), box, .1 / camera.z, budget));
  }
  return clipHomogeneousPolygon(vertices, box).map(([x, y]) => ({ x: x * camera.z + view.width / 2, y: y * camera.z + view.height / 2 }));
}
