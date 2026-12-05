import { afterEach, beforeEach, expect, it, vi } from 'vitest';
let decodes: (() => void)[];
beforeEach(() => {
  vi.resetModules(); decodes = [];
  vi.stubGlobal('fetch', async () => ({ blob: async () => new Blob(['x'], { type: 'image/png' }) }));
  vi.stubGlobal('Image', class {
    naturalWidth = 4000; naturalHeight = 4000; decoding = ''; src = '';
    decode() { return new Promise<void>(resolve => decodes.push(resolve)); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); });
const file = (id: string) => ({ id, dataURL: `data:image/png;base64,${id}`, mimeType: 'image/png', created: 1 } as any);
async function finishDecode() { await vi.waitFor(() => expect(decodes.length).toBeGreaterThan(0)); decodes.shift()!(); }
it('canceled decodes cannot consume the budget needed by a visible resource', async () => {
  const resources = await import('./image-resources');
  const active = [];
  for (let i = 0; i < 3; i++) { const lease = resources.acquireImage(file(`${i}`)); await finishDecode(); await lease.promise; active.push(lease); }
  const canceled = resources.acquireImage(file('canceled')), visible = resources.acquireImage(file('visible'));
  const rejection = canceled.promise.catch(error => String(error));
  await vi.waitFor(() => expect(decodes).toHaveLength(2)); canceled.release();
  decodes.shift()!(); decodes.shift()!();
  expect(await rejection).toContain('cancelada'); expect((await visible.promise).image.src).not.toBe('');
  expect(resources.imageResourceStats().activeBytes).toBeLessThan(256 * 2 ** 20);
  active.forEach(lease => lease.release()); visible.release();
});
it('budget availability wakes a blocked consumer for reacquisition', async () => {
  const resources = await import('./image-resources'), active = [];
  for (let i = 0; i < 4; i++) { const lease = resources.acquireImage(file(`${i}`)); await finishDecode(); await lease.promise; active.push(lease); }
  const asset = file('blocked'), blocked = resources.acquireImage(asset);
  const result = blocked.promise.catch(error => error); await finishDecode();
  expect(await result).toBeInstanceOf(resources.ImageBudgetError); blocked.release();
  let retried: ReturnType<typeof resources.acquireImage> | undefined;
  const unsubscribe = resources.subscribeImageAvailability(() => { retried ??= resources.acquireImage(asset); });
  active.shift()!.release(); await finishDecode(); expect((await retried!.promise).width).toBe(4000);
  unsubscribe(); active.forEach(lease => lease.release()); retried!.release();
});
it('reacquisition cannot receive a disposed resource from an older pending decoder entry', async () => {
  const resources = await import('./image-resources'), asset = file('same');
  const first = resources.acquireImage(asset), settled = first.promise.catch(() => {});
  await vi.waitFor(() => expect(decodes).toHaveLength(1)); decodes.shift()!();
  // Release after the decode continuation can publish its resource, but before
  // all promise handoffs have settled. The 64MB idle resource must be evicted.
  await Promise.resolve(); first.release();
  const second = resources.acquireImage(asset); await finishDecode();
  await settled; expect((await second.promise).image.src).not.toBe(''); second.release();
});
it('retained viewport surfaces have an aggregate pixel budget and release their backing stores', async () => {
  const pool = await import('./raster-budget');
  const canvases = Array.from({ length: 100 }, () => ({ width: 0, height: 0 }) as HTMLCanvasElement);
  const admitted = canvases.filter(canvas => pool.reserveRaster(canvas, 1920, 1080));
  expect(admitted).toHaveLength(8); expect(pool.rasterBudgetStats().pixels).toBeLessThanOrEqual(pool.rasterBudgetStats().limit);
  pool.releaseRaster(admitted.pop()!); expect(pool.reserveRaster(canvases[99], 1920, 1080)).toBe(true);
  canvases.forEach(canvas => pool.releaseRaster(canvas)); expect(pool.rasterBudgetStats().pixels).toBe(0);
});
