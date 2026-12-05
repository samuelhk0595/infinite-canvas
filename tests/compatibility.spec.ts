import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
});

test('overlapping scale projections never become document edits or history entries', async ({ page }) => {
  const snapshot = () => page.evaluate(() => JSON.stringify([...window.__atlas!.doc.records.values()], (_, v) => typeof v === 'bigint' ? v.toString() : v));
  const before = await snapshot();
  for (let i = 0; i < 16; i++) { await page.evaluate(() => window.__atlas!.zoom(0.5)); await page.waitForTimeout(20); }
  for (let i = 0; i < 16; i++) { await page.evaluate(() => window.__atlas!.zoom(-0.5)); await page.waitForTimeout(20); }
  expect(await snapshot()).toBe(before);
  expect(await page.evaluate(() => window.__atlas!.history.canUndo)).toBe(false);
});

test('real dragging after rebase preserves world scale and position on return', async ({ page }) => {
  await page.evaluate(() => window.__atlas!.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} })));
  await page.keyboard.press('r'); await page.mouse.move(400, 350); await page.mouse.down();
  await page.mouse.move(600, 450, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(100);
  await page.keyboard.press('Escape');
  const original = await page.evaluate(() => [...window.__atlas!.doc.records.values()][0].element.width);
  await page.evaluate(() => window.__atlas!.zoom(1)); await page.waitForTimeout(100);
  // Select using exact SDK position, then drag the center: actual pointer-driven editing.
  const bounds = await page.evaluate(() => {
    const e = window.__atlas!, el = e.api!.getSceneElements()[0];
    return { x: (el.x + el.width / 2) * e.doc.camera.z + e.view.width / 2, y: el.y * e.doc.camera.z + e.view.height / 2 + 66 };
  });
  await page.mouse.move(bounds.x, bounds.y); await page.mouse.down(); await page.mouse.move(bounds.x + 40, bounds.y + 20, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(100);
  const moved = await page.evaluate(() => [...window.__atlas!.doc.records.values()][0]);
  expect(moved.element.width).toBe(original);
  expect(moved.e).toBe(0);
  await page.evaluate(() => window.__atlas!.home());
  const p = await page.evaluate(() => window.__atlas!.api!.getSceneElements()[0]);
  expect(p.x).toBeCloseTo(400 - 1164 / 2 + 20);
});

test('image import, render, deep navigation and reload retain binary assets', async ({ page }) => {
  await page.evaluate(async () => {
    const e = window.__atlas!;
    await e.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} }));
    e.zoom(1500);
    const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 60;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#ff3366'; ctx.fillRect(0, 0, 80, 60);
    const file = { id: 'test-image', dataURL: canvas.toDataURL(), mimeType: 'image/png', created: Date.now(), lastRetrieved: Date.now() };
    const modulePath = '/node_modules/.vite/deps/@excalidraw_excalidraw.js';
    const { convertToExcalidrawElements } = await import(modulePath);
    const elements = convertToExcalidrawElements([{ type: 'image', x: -100, y: -80, width: 200, height: 150, fileId: 'test-image', status: 'saved', scale: [-1, 1] }]);
    e.api!.addFiles([file as any]); e.addElements(elements);
  });
  await expect(page.getByTestId('world-layer').locator('image')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => Object.keys(window.__atlas!.doc.files).length)).toBe(1);
  await page.evaluate(() => window.__atlas!.flushSave());
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await expect(page.getByTestId('world-layer').locator('image')).toHaveCount(1);
  expect(await page.evaluate(() => window.__atlas!.doc.camera.e)).toBe(-1500);
});

test('bound text and connected arrows retain relations across rebases and shape movement', async ({ page }) => {
  await page.evaluate(async () => {
    const e = window.__atlas!;
    await e.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} }));
    const modulePath = '/node_modules/.vite/deps/@excalidraw_excalidraw.js';
    const { convertToExcalidrawElements } = await import(modulePath);
    e.addElements(convertToExcalidrawElements([
      { id: 'box-a', type: 'rectangle', x: -300, y: -100, width: 160, height: 120, label: { text: 'Origem', fontFamily: 2 } },
      { id: 'box-b', type: 'rectangle', x: 100, y: -100, width: 160, height: 120, label: { text: 'Destino', fontFamily: 2 } },
      { id: 'connector', type: 'arrow', x: -135, y: -40, points: [[0, 0], [230, 0]], start: { id: 'box-a' }, end: { id: 'box-b' }, label: { text: 'Fluxo', fontFamily: 2 } },
    ], { regenerateIds: false }));
  });
  await expect(page.getByTestId('world-layer')).toContainText('Origem');
  await expect(page.getByTestId('world-layer')).toContainText('Destino');
  const bindings = await page.evaluate(() => {
    const el = window.__atlas!.doc.records.get('connector')!.element as any; return [el.startBinding.elementId, el.endBinding.elementId];
  });
  expect(bindings).toEqual(['box-a', 'box-b']);
  for (let i = 0; i < 6; i++) { await page.evaluate(() => window.__atlas!.zoom(1)); await page.waitForTimeout(20); }
  await page.evaluate(() => window.__atlas!.home());
  const beforeMove = await page.evaluate(() => JSON.stringify(window.__atlas!.doc.records.get('connector'), (_, v) => typeof v === 'bigint' ? v.toString() : v));
  await page.mouse.move(362, 433); await page.mouse.down(); await page.mouse.move(362, 393, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window.__atlas!.doc.records.get('connector')!.element as any).startBinding?.elementId)).toBe('box-a');
  expect(await page.evaluate(() => JSON.stringify(window.__atlas!.doc.records.get('connector'), (_, v) => typeof v === 'bigint' ? v.toString() : v))).not.toBe(beforeMove);
  await page.evaluate(() => window.__atlas!.flushSave());
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await expect(page.getByTestId('world-layer')).toContainText('Fluxo');
});
