/** Aggregate retained viewport canvases, separate from decoded image assets.
 * Temporary sampling buffers and browser/SDK/GPU allocations are not included. */
const MAX_PIXELS = 16_777_216; // 64 MiB of RGBA display surfaces
const surfaces = new Map<HTMLCanvasElement, number>();
const listeners = new Set<() => void>();
let pixels = 0, revision = 0, queued = false;
function changed() {
  revision++;
  if (!queued) { queued = true; queueMicrotask(() => { queued = false; for (const listener of listeners) listener(); }); }
}
export const subscribeRasterBudget = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const rasterBudgetRevision = () => revision;
export const rasterBudgetStats = () => ({ surfaces: surfaces.size, pixels, limit: MAX_PIXELS });
export function releaseRaster(canvas: HTMLCanvasElement) {
  const previous = surfaces.get(canvas);
  if (previous != null) { surfaces.delete(canvas); pixels -= previous; canvas.width = canvas.height = 0; changed(); }
}
export function reserveRaster(canvas: HTMLCanvasElement, width: number, height: number): boolean {
  const requested = Math.ceil(width) * Math.ceil(height), previous = surfaces.get(canvas) ?? 0;
  if (requested === previous) return true;
  if (!Number.isSafeInteger(requested) || requested <= 0 || pixels - previous + requested > MAX_PIXELS) { releaseRaster(canvas); return false; }
  pixels += requested - previous; surfaces.set(canvas, requested);
  return true; // allocations do not wake blocked consumers; releases do
}
