import { add, sub, shift, fromNumber, toNumber, ZERO, type Dyadic } from './dyadic';
export interface Camera { x: Dyadic; y: Dyadic; e: number; z: number }
export interface Viewport { width: number; height: number }
export interface Point { x: number; y: number }
export const homeCamera = (): Camera => ({ x: ZERO, y: ZERO, e: 0, z: 1 });
export function worldAt(c: Camera, p: Point, view: Viewport) {
  return {
    x: add(c.x, shift(fromNumber((p.x - view.width / 2) / c.z), c.e)),
    y: add(c.y, shift(fromNumber((p.y - view.height / 2) / c.z), c.e)),
  };
}
export function screenAt(c: Camera, p: { x: Dyadic; y: Dyadic }, view: Viewport): Point {
  return { x: toNumber(sub(p.x, c.x), c.e) * c.z + view.width / 2, y: toNumber(sub(p.y, c.y), c.e) * c.z + view.height / 2 };
}
/** Positive octaves zoom IN. No evaluation of the global magnification. */
export function zoomAt(c: Camera, octaves: number, p: Point, view: Viewport): Camera {
  if (!Number.isFinite(octaves)) throw new Error('Zoom inválido.');
  const anchor = worldAt(c, p, view);
  const log = Math.log2(c.z) + octaves;
  const integer = Math.floor(log);
  let z = 2 ** (log - integer), e = c.e - integer;
  // A tiny negative log can round (log - floor(log)) to exactly 1.
  // Renormalize that binary64 boundary rather than persisting forbidden z=2.
  if (z >= 2) { z /= 2; e--; }
  if (!Number.isSafeInteger(e)) throw new Error('Limite de recursos da câmera atingido.');
  return {
    x: sub(anchor.x, shift(fromNumber((p.x - view.width / 2) / z), e)),
    y: sub(anchor.y, shift(fromNumber((p.y - view.height / 2) / z), e)),
    e, z,
  };
}
export function pan(c: Camera, dx: number, dy: number): Camera {
  return { ...c, x: sub(c.x, shift(fromNumber(dx / c.z), c.e)), y: sub(c.y, shift(fromNumber(dy / c.z), c.e)) };
}
export function zoomLabel(c: Camera): string {
  const log10 = (-c.e + Math.log2(c.z)) * Math.LOG10E * Math.LN2;
  if (Math.abs(log10) < 4) return `${(10 ** log10 * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const exp = Math.floor(log10);
  return `${(10 ** (log10 - exp)).toFixed(2)} × 10^${exp}×`;
}
