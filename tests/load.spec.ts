import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { readFile } from 'node:fs/promises';

test('5000 mixed records survive repeated ±20000-level navigation, local editing and reload', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await page.evaluate(async () => {
    const path = '/node_modules/.vite/deps/@excalidraw_excalidraw.js'; const { convertToExcalidrawElements } = await import(path);
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#0a78dc'; ctx.fillRect(0, 0, 128, 128);
    const [image, text] = convertToExcalidrawElements([{ type: 'image', x: -16, y: -16, width: 32, height: 32, fileId: 'shared', status: 'saved', scale: [1, 1] }, { type: 'text', x: 0, y: 0, text: 'Load', fontFamily: 2, fontSize: 12 }]);
    const elements = Array.from({ length: 5000 }, (_, i) => ({ ...(i % 2 ? text : image), id: `record-${i}`, x: i === 0 ? -16 : i < 100 ? -500 + i % 20 * 50 : 1e6 + i * 100, y: i === 0 ? -16 : i < 100 ? -300 + Math.floor(i / 20) * 80 : 1e4 }));
    await window.__atlas!.importText(JSON.stringify({ type: 'excalidraw', elements, files: { shared: { id: 'shared', dataURL: canvas.toDataURL(), mimeType: 'image/png', created: 1 } } }));
  });
  await expect(page.locator('[data-world-id="record-0"] image')).toHaveCount(1);
  const report = await page.evaluate(async () => {
    const e = window.__atlas!, before = JSON.stringify([...e.doc.records.values()], (_, v) => typeof v === 'bigint' ? v.toString() : v);
    const start = performance.now();
    for (let round = 0; round < 3; round++) for (const exponent of [0, -8, -40, -1200, -20000, 0, 40, 1200, 20000, 0]) {
      e.navigate({ x: { n: 0n, e: 0 }, y: { n: 0n, e: 0 }, e: exponent, z: 1 });
      await new Promise(requestAnimationFrame);
    }
    for (let i = 0; i < 80; i++) { e.zoom(i % 16 < 8 ? .125 : -.125); await new Promise(requestAnimationFrame); }
    e.home();
    return { duration: performance.now() - start, unchanged: before === JSON.stringify([...e.doc.records.values()], (_, v) => typeof v === 'bigint' ? v.toString() : v), undo: e.history.canUndo, local: e.baseline.size };
  });
  expect(report.unchanged).toBe(true); expect(report.undo).toBe(false); expect(report.local).toBeLessThan(150);
  // Assert real source pixels, not merely a surviving image DOM node.
  await expect(page.locator('[data-world-id="record-0"] image')).toHaveCount(1);
  const screenshot = PNG.sync.read(await page.screenshot()), offset = (533 * screenshot.width + 582) * 4;
  expect([...screenshot.data.slice(offset, offset + 4)]).toEqual([10, 120, 220, 255]);
  await page.evaluate(() => {
    const e = window.__atlas!, before = e.doc.records.get('record-1')!;
    e.api!.updateScene({ elements: e.api!.getSceneElements().map(el => el.id === before.id ? { ...el, strokeColor: '#ff0000' } : el) });
  });
  await expect.poll(() => page.evaluate(() => window.__atlas!.doc.records.get('record-1')!.element.strokeColor)).toBe('#ff0000');
  await page.evaluate(async () => {
    const e = window.__atlas!; e.commit(); if (!e.history.canUndo) throw new Error('Local edit was not recorded');
    e.undo(); e.redo(); await e.flushSave();
  });
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  expect(await page.evaluate(() => ({ count: window.__atlas!.doc.records.size, color: window.__atlas!.doc.records.get('record-1')!.element.strokeColor, assets: Object.keys(window.__atlas!.doc.files).length }))).toEqual({ count: 5000, color: '#ff0000', assets: 1 });
  await expect(page.getByRole('alert')).toHaveCount(0); expect(errors).toEqual([]);
});

test('invalid noneditable import is rejected before replacing or autosaving the current document', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  const payload = await page.evaluate(async () => {
    const path = '/src/engine/persistence.ts'; const { serialize } = await import(path);
    const e = window.__atlas!; await e.flushSave();
    const before = serialize(e.doc), bad = JSON.parse(before);
    bad.camera.e = -10; bad.records[0].element.boundElements = {}; return { before, bad: JSON.stringify(bad) };
  });
  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('import-file').setInputFiles({ name: 'invalid.atlas.json', mimeType: 'application/json', buffer: Buffer.from(payload.bad) });
  await expect(page.getByRole('alert')).toContainText('inválidos');
  expect(await page.evaluate(async () => { const path = '/src/engine/persistence.ts'; return (await import(path)).serialize(window.__atlas!.doc); })).toBe(payload.before);
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  expect(await page.evaluate(async () => { const path = '/src/engine/persistence.ts'; return (await import(path)).serialize(window.__atlas!.doc); })).toBe(payload.before);
});

test('SDK and image-resource retention remain bounded across 80 document replacements', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  const cdp = await context.newCDPSession(page), heaps: number[] = [];
  for (const end of [10, 40, 80]) {
    await page.evaluate(async ({ start, end }) => {
      const e = window.__atlas!, path = '/node_modules/.vite/deps/@excalidraw_excalidraw.js'; const { convertToExcalidrawElements } = await import(path);
      const elements = convertToExcalidrawElements([{ id: 'picture', type: 'image', x: -32, y: -32, width: 64, height: 64, fileId: 'asset', status: 'saved', scale: [1, 1] }], { regenerateIds: false });
      for (let i = start; i < end; i++) {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64; const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = `rgb(${i},100,200)`; ctx.fillRect(0, 0, 64, 64);
        await e.importText(JSON.stringify({ type: 'excalidraw', elements: elements.map((el: any) => ({ ...el, id: `picture-${i}` })), files: { asset: { id: 'asset', dataURL: canvas.toDataURL(), mimeType: 'image/png', created: 1 } } }));
        await new Promise(resolve => setTimeout(resolve, 25));
        if (Object.keys(e.api!.getFiles()).length !== 1 || e.api!.getFiles().asset.dataURL !== e.doc.files.asset.dataURL) throw new Error('Stale SDK asset retained');
      }
    }, { start: end === 10 ? 0 : end === 40 ? 10 : 40, end });
    await cdp.send('HeapProfiler.collectGarbage'); heaps.push((await cdp.send('Runtime.getHeapUsage')).usedSize);
  }
  expect(heaps[2] - heaps[0]).toBeLessThan(16 * 2 ** 20); // retained JS heap, not GPU/decoded/process memory
  const resources = await page.evaluate(async () => { const path = '/src/engine/image-resources.ts'; return (await import(path)).imageResourceStats(); });
  expect(await page.evaluate(() => (window.__atlas as any).observedIds.size)).toBe(1);
  expect(resources.entries).toBeLessThanOrEqual(65); expect(resources.idle).toBeLessThanOrEqual(64); expect(resources.idleBytes).toBeLessThanOrEqual(32 * 2 ** 20);
  await expect(page.locator('.world-layer image')).toHaveCount(1); await expect(page.getByRole('alert')).toHaveCount(0);
});

test('legacy local JSON and its z=2 rounding boundary migrate without changing the view', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await page.evaluate(async () => {
    const path = '/src/engine/persistence.ts'; const { serialize, saveLocal } = await import(path);
    const e = window.__atlas!; await e.flushSave(); const raw = JSON.parse(serialize(e.doc));
    raw.camera.e = 1; raw.camera.z = 2; await saveLocal(JSON.stringify(raw));
  });
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  expect(await page.evaluate(() => ({ e: window.__atlas!.doc.camera.e, z: window.__atlas!.doc.camera.z, count: window.__atlas!.doc.records.size }))).toEqual({ e: 0, z: 1, count: 24 });
  await page.evaluate(() => window.__atlas!.flushSave());
  const saved: any = await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('atlas-infinite-v1'); request.onsuccess = () => {
      const db = request.result, tx = db.transaction('documents', 'readonly'), current = tx.objectStore('documents').get('current');
      current.onsuccess = () => resolve(current.result); tx.oncomplete = () => db.close();
    };
  }));
  expect(saved.format).toBe('atlas-local-assets-v1'); expect(JSON.parse(saved.document).camera.z).toBe(1);
});

test('a corrupt local document can be exported for recovery without being overwritten', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await page.evaluate(async () => {
    await window.__atlas!.flushSave();
    await new Promise<void>(resolve => { const request = indexedDB.open('atlas-infinite-v1'); request.onsuccess = () => {
      const db = request.result, tx = db.transaction('documents', 'readwrite'); tx.objectStore('documents').put('{"broken":', 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
    }; });
  });
  await page.reload(); await expect(page.getByRole('heading', { name: 'Seu atlas está protegido.' })).toBeVisible();
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Exportar dados para recuperação' }).click();
  const download = await pending, path = await download.path();
  const recovery = JSON.parse(await readFile(path!, 'utf8'));
  expect(recovery.type).toBe('atlas-local-recovery'); expect(recovery.entries.find(([key]: [string, unknown]) => key === 'current')[1]).toBe('{"broken":');
  await page.reload(); await expect(page.getByRole('heading', { name: 'Seu atlas está protegido.' })).toBeVisible();
});
