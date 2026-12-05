import { test, expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

async function open(page: Page) {
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
}
async function imageScene(page: Page, options: { color?: string; crop?: boolean; alpha?: number; gradient?: boolean; rounded?: boolean } = {}, wait = true) {
  await page.evaluate(async options => {
    const e = window.__atlas!, canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!; ctx.globalAlpha = options.alpha ?? 1;
    if (options.gradient) { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 32, 64); ctx.fillStyle = '#0000ff'; ctx.fillRect(32, 0, 32, 64); }
    else if (options.color) { ctx.fillStyle = options.color; ctx.fillRect(0, 0, 64, 64); }
    else for (const [i, color] of ['#f02040', '#20b450', '#2050f0', '#f0b420'].entries()) { ctx.fillStyle = color; ctx.fillRect(i % 2 * 32, Math.floor(i / 2) * 32, 32, 32); }
    const sdkPath = '/node_modules/.vite/deps/@excalidraw_excalidraw.js'; const { convertToExcalidrawElements } = await import(sdkPath);
    const elements = convertToExcalidrawElements([{ id: 'picture', type: 'image', x: -64, y: -64, width: 128, height: 128, fileId: 'asset', status: 'saved', scale: options.crop ? [-1, -1] : [1, 1], angle: options.crop ? .37 : 0, opacity: options.alpha ? 60 : 100 }], { regenerateIds: false });
    if (options.crop) elements[0].crop = { x: 0, y: 0, width: 32, height: 64, naturalWidth: 64, naturalHeight: 64 };
    if (options.rounded) Object.assign(elements[0], { x: -40, y: -40, width: 80, height: 80, roundness: { type: 2 } });
    await e.importText(JSON.stringify({ type: 'excalidraw', elements, files: { asset: { id: 'asset', dataURL: canvas.toDataURL(), mimeType: 'image/png', created: 1 } } }));
  }, options);
  if (wait) await expect(page.locator('[data-world-id="picture"] image')).toHaveCount(1);
}
async function cleanView(page: Page) { await page.addStyleTag({ content: '.excalidraw,.canvas-caption,.bottom-controls,.canvas-status,.navigation-hint {visibility:hidden!important}' }); }
const pixel = (image: PNG, x: number, y: number) => [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
async function expectPixel(page: Page, x: number, y: number, expected: number[], tolerance = 1) {
  const actual = pixel(PNG.sync.read(await page.screenshot()), x, y);
  actual.forEach((value, i) => expect(Math.abs(value - expected[i]), `${actual} vs ${expected}, channel ${i}`).toBeLessThanOrEqual(tolerance));
}
const snapshot = (page: Page) => page.evaluate(() => JSON.stringify({ records: [...window.__atlas!.doc.records.values()], files: window.__atlas!.doc.files }, (_, value) => typeof value === 'bigint' ? value.toString() : value));

test('raster ink survives 2^20000, real wheel bursts, export and reload without changing source assets', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page); await imageScene(page); await cleanView(page);
  const before = await snapshot(page), anchor = { x: 550.5, y: 501.5 - 66 };
  await expectPixel(page, 550, 501, [240, 32, 64]);
  let level = 0;
  for (const next of [4, 8, 12, 20, 40, 1200, 20000]) {
    await page.evaluate(({ delta, anchor }) => window.__atlas!.zoom(delta, anchor), { delta: next - level, anchor });
    if (next >= 8) await expect(page.locator('[data-image-renderer="viewport"]')).toHaveCount(1);
    await expectPixel(page, 550, 501, [240, 32, 64]); level = next;
  }
  await page.evaluate(() => window.__atlas!.home());
  // Keep the native canvas visible as an event target; the SVG owns the static ink.
  await page.addStyleTag({ content: '.excalidraw {visibility:visible!important}' });
  await page.mouse.move(550.5, 501.5);
  for (let i = 0; i < 110; i++) await page.mouse.wheel(0, -4320);
  await expect.poll(() => page.evaluate(() => -window.__atlas!.doc.camera.e)).toBeGreaterThan(1100);
  await expectPixel(page, 550, 501, [240, 32, 64]);
  expect(await snapshot(page)).toBe(before);
  expect(await page.evaluate(() => window.__atlas!.history.canUndo)).toBe(false);
  await page.evaluate(async () => {
    const path = '/src/engine/persistence.ts'; const { serialize, deserialize } = await import(path);
    const e = window.__atlas!; if (deserialize(serialize(e.doc)).files.asset.dataURL !== e.doc.files.asset.dataURL) throw new Error('Asset round trip failed');
    await e.flushSave();
  });
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1); await cleanView(page);
  await expect(page.locator('[data-image-renderer="viewport"]')).toHaveCount(1);
  await expectPixel(page, 550, 501, [240, 32, 64]); expect(await snapshot(page)).toBe(before); expect(errors).toEqual([]);
});

test('cropping, both flips, rotation, source alpha and element opacity survive the extreme renderer transition', async ({ page }) => {
  await open(page); await imageScene(page, { crop: true, alpha: .5 }); await cleanView(page);
  const anchor = await page.evaluate(() => {
    const e = window.__atlas!, el = e.doc.records.get('picture')!.element;
    // Display UV (1/4,1/4) maps to the blue source quadrant after both flips and crop.
    const dx = -32, dy = -32;
    return { x: Math.floor(e.view.width / 2 + dx * Math.cos(el.angle) - dy * Math.sin(el.angle)), y: Math.floor(66 + e.view.height / 2 + dx * Math.sin(el.angle) + dy * Math.cos(el.angle)) };
  });
  const expected = [183, 197, 243]; await expectPixel(page, anchor.x, anchor.y, expected, 2);
  const before = await snapshot(page); let level = 0;
  for (const next of [8, 12, 20, 1200]) {
    await page.evaluate(({ delta, p }) => window.__atlas!.zoom(delta, { x: p.x + .5, y: p.y + .5 - 66 }), { delta: next - level, p: anchor });
    await expect(page.locator('[data-image-renderer="viewport"]')).toHaveCount(1);
    await expectPixel(page, anchor.x, anchor.y, expected, 2); level = next;
  }
  expect(await snapshot(page)).toBe(before);
});

test('viewport rasterizer samples actual neighboring pixels instead of replacing images with a flat proxy', async ({ page }) => {
  await open(page); await imageScene(page, { gradient: true }); await cleanView(page);
  for (const depth of [7, 8, 12, 20, 1200]) {
    await page.evaluate(async depth => {
      const path = '/src/engine/dyadic.ts'; const { fromNumber } = await import(path);
      window.__atlas!.navigate({ x: fromNumber(-.5), y: fromNumber(0), e: -depth, z: 1 });
    }, depth);
    if (depth === 8) await expect(page.locator('[data-image-renderer] canvas')).toHaveAttribute('data-image-sampling', 'bounded-canvas');
    for (const x of [200, 582, 900]) {
      const source = 31.75 + (x + .5 - 582) / (2 * 2 ** depth); // 128 displayed units / 64 source pixels
      const blue = Math.round(Math.max(0, Math.min(1, source - 31.5)) * 255);
      await expectPixel(page, x, 533, [255 - blue, 0, blue], 2);
    }
  }
});

test('giant image edges clip exactly while the exterior remains background', async ({ page }) => {
  await open(page); await imageScene(page, { color: '#f02040' }); await cleanView(page);
  await page.evaluate(async () => {
    const path = '/src/engine/dyadic.ts'; const { fromNumber } = await import(path);
    window.__atlas!.navigate({ x: fromNumber(-64), y: fromNumber(0), e: -1200, z: 1 });
  });
  await expect(page.locator('[data-image-renderer="viewport"]')).toHaveCount(1);
  await expectPixel(page, 482, 533, [248, 247, 244]); await expectPixel(page, 682, 533, [240, 32, 64]);
});

test('same-ID asset replacement resets SDK retention and camera-only saves do not rewrite image payloads', async ({ page }) => {
  await open(page);
  for (const color of ['#ff0000', '#0000ff', '#00ff00']) {
    await imageScene(page, { color });
    expect(await page.evaluate(() => {
      const e = window.__atlas!; return Object.keys(e.api!.getFiles()).length === 1 && e.api!.getFiles().asset.dataURL === e.doc.files.asset.dataURL;
    })).toBe(true);
  }
  await cleanView(page); await expectPixel(page, 582, 533, [0, 255, 0]);
  const stats = await page.evaluate(async () => {
    const e = window.__atlas!; await e.flushSave();
    const put = IDBObjectStore.prototype.put; let assetWrites = 0, metadataWrites = 0;
    IDBObjectStore.prototype.put = function(value: any, key?: IDBValidKey) {
      if (typeof key === 'string' && key.startsWith('asset:')) assetWrites++;
      if (key === 'current') metadataWrites++;
      return put.call(this, value, key!);
    };
    try { for (let i = 0; i < 8; i++) { e.zoom(i % 2 ? -.25 : .25); await e.flushSave(); } }
    finally { IDBObjectStore.prototype.put = put; }
    return { assetWrites, metadataWrites };
  });
  expect(stats).toEqual({ assetWrites: 0, metadataWrites: 8 });
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1); await cleanView(page);
  await expect(page.locator('[data-world-id="picture"] image')).toHaveCount(1); await expectPixel(page, 582, 533, [0, 255, 0]);
});

test('asset ownership tokens prevent cross-tab same-ID corruption (last complete save wins)', async ({ page, context }) => {
  await open(page); await imageScene(page, { color: '#ff0000' }); await page.evaluate(() => window.__atlas!.flushSave());
  const second = await context.newPage(); await open(second); await imageScene(second, { color: '#0000ff' }); await second.evaluate(() => window.__atlas!.flushSave());
  await page.evaluate(async () => { window.__atlas!.zoom(.25); await window.__atlas!.flushSave(); });
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1); await cleanView(page);
  await expect(page.locator('[data-world-id="picture"] image')).toHaveCount(1); await expectPixel(page, 582, 533, [255, 0, 0]);
  await second.close();
});

test('rounded image corners keep their clipping at normal size and exact arc boundaries through 2^20000', async ({ page }) => {
  await open(page); await imageScene(page, { color: '#ff0000', rounded: true }); await cleanView(page);
  await expectPixel(page, 543, 494, [248, 247, 244]); await expectPixel(page, 552, 503, [255, 0, 0]);
  const before = await snapshot(page);
  for (const depth of [12, 1200, 20000]) {
    await page.evaluate(async depth => {
      const path = '/src/engine/dyadic.ts'; const { fromNumber } = await import(path);
      window.__atlas!.navigate({ x: fromNumber(-32), y: fromNumber(-36), e: -depth, z: 1 });
    }, depth);
    await expect(page.locator('[data-image-renderer="viewport"]')).toHaveCount(1);
    await expectPixel(page, 482, 533, [248, 247, 244]); await expectPixel(page, 682, 533, [255, 0, 0]);
  }
  expect(await snapshot(page)).toBe(before); await expect(page.getByRole('alert')).toHaveCount(0);
});

test('SVG normalization remains SDK-local and never rewrites canonical image bytes', async ({ page }) => {
  await open(page);
  const original = await page.evaluate(async () => {
    const path = '/node_modules/.vite/deps/@excalidraw_excalidraw.js'; const { convertToExcalidrawElements } = await import(path);
    const dataURL = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>');
    const elements = convertToExcalidrawElements([{ id: 'picture', type: 'image', x: -64, y: -64, width: 128, height: 128, fileId: 'asset', status: 'saved', scale: [1, 1] }], { regenerateIds: false });
    await window.__atlas!.importText(JSON.stringify({ type: 'excalidraw', elements, files: { asset: { id: 'asset', dataURL, mimeType: 'image/svg+xml', created: 1, version: 1 } } }));
    return dataURL;
  });
  await cleanView(page); await expect(page.locator('[data-world-id="picture"] image')).toHaveCount(1);
  expect(await page.evaluate(() => window.__atlas!.doc.files.asset.dataURL)).toBe(original);
  await page.evaluate(() => window.__atlas!.zoom(1200));
  await expect(page.locator('[data-image-flat]')).toHaveCount(1); await expectPixel(page, 582, 533, [255, 0, 0]);
  expect(await page.evaluate(() => window.__atlas!.doc.files.asset.dataURL)).toBe(original);
  await page.evaluate(() => window.__atlas!.flushSave()); await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  expect(await page.evaluate(() => window.__atlas!.doc.files.asset.dataURL)).toBe(original);
});

test('transient image failures can be retried without remounting or changing the document', async ({ page }) => {
  await page.addInitScript(() => {
    const fetch = window.fetch; let failed = false;
    window.fetch = function(input: RequestInfo | URL, init?: RequestInit) {
      if (!failed && String(input).startsWith('data:image/')) { failed = true; return Promise.reject(new TypeError('Temporary image failure')); }
      return fetch.call(this, input, init);
    };
  });
  await open(page); await imageScene(page, { color: '#ff0000' }, false);
  await expect(page.getByRole('alert')).toContainText('Temporary image failure'); const before = await snapshot(page);
  await page.getByRole('alert').getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('[data-world-id="picture"] image')).toHaveCount(1); await expect(page.getByRole('alert')).toHaveCount(0);
  await cleanView(page); await expectPixel(page, 582, 533, [255, 0, 0]); expect(await snapshot(page)).toBe(before);
});

test('overlapping viewport images obey the surface budget, retry when capacity is freed, and use no canvases at deep subpixel scale', async ({ page }) => {
  await open(page); await imageScene(page, { gradient: true }); await cleanView(page);
  await page.evaluate(async () => {
    const e = window.__atlas!, r = e.doc.records.get('picture')!;
    e.doc.records = new Map(Array.from({ length: 20 }, (_, i) => { const id = `overlap-${i}`; return [id, { ...r, id, element: { ...r.element, id } }]; }));
    e.zoom(12);
  });
  await expect(page.getByRole('alert')).toContainText('64 MiB');
  const stats = () => page.evaluate(async () => { const path = '/src/engine/raster-budget.ts'; return (await import(path)).rasterBudgetStats(); });
  expect((await stats()).pixels).toBeLessThanOrEqual((await stats()).limit);
  await page.evaluate(() => { const e = window.__atlas!; e.doc.records = new Map([...e.doc.records].slice(10)); e.project(); });
  await expect.poll(async () => (await stats()).surfaces).toBe(10);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.locator('[data-image-renderer] canvas').evaluateAll(nodes => nodes.every(canvas => (canvas as HTMLCanvasElement).width > 0))).toBe(true);
  await page.evaluate(() => window.__atlas!.zoom(1188));
  await expect(page.locator('[data-image-flat]')).toHaveCount(10); await expect(page.locator('.world-layer canvas')).toHaveCount(0);
  expect((await stats()).pixels).toBe(0); await expectPixel(page, 582, 533, [128, 0, 128], 1);
});

test('strongly anisotropic images use the finite software fallback without changing their canonical geometry', async ({ page }) => {
  await open(page); await imageScene(page, { gradient: true }); await cleanView(page);
  await page.evaluate(async () => {
    const path = '/src/engine/dyadic.ts'; const { fromNumber } = await import(path);
    const e = window.__atlas!, r = e.doc.records.get('picture')!;
    e.doc.records.set(r.id, { ...r, x: fromNumber(-500_000_000), element: { ...r.element, width: 1_000_000_000 } }); e.zoom(10);
  });
  const before = await snapshot(page);
  await expect(page.locator('[data-image-renderer] canvas')).toHaveAttribute('data-image-sampling', 'software');
  await expectPixel(page, 582, 533, [128, 0, 128], 1); await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await snapshot(page)).toBe(before);
});
