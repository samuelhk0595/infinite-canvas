import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
});

test('resizing using the native corner handle at a different scale edits canonical dimensions', async ({ page }) => {
  await page.evaluate(() => window.__atlas!.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} })));
  await page.keyboard.press('r'); await page.mouse.move(450, 400); await page.mouse.down();
  await page.mouse.move(550, 460, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(100);
  await page.evaluate(() => window.__atlas!.zoom(1)); await page.waitForTimeout(100);
  const corner = await page.evaluate(() => {
    const e = window.__atlas!, el = e.api!.getSceneElements()[0];
    return { x: (el.x + el.width) * e.doc.camera.z + e.view.width / 2 + 4, y: (el.y + el.height) * e.doc.camera.z + e.view.height / 2 + 66 + 4 };
  });
  await page.mouse.move(corner.x, corner.y); await page.mouse.down(); await page.mouse.move(corner.x + 80, corner.y + 40, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(100);
  const resized = await page.evaluate(() => [...window.__atlas!.doc.records.values()][0]);
  expect(resized.element.width).toBeCloseTo(140, 0);
  expect(resized.element.height).toBeCloseTo(80, 0);
  expect(resized.e).toBe(0);
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => [...window.__atlas!.doc.records.values()][0].element.width)).toBe(100);
});

test('copy at one depth and paste at another remains editable and persistent', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => window.__atlas!.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} })));
  await page.keyboard.press('r'); await page.mouse.move(430, 370); await page.mouse.down();
  await page.mouse.move(620, 500, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(100);
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('excalidraw/clipboard');
  await page.keyboard.press('Escape'); await page.evaluate(() => window.__atlas!.zoom(1000));
  await page.mouse.move(550, 500); await page.keyboard.press('Control+v');
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(2);
  expect(await page.evaluate(() => [...window.__atlas!.doc.records.values()].map(r => r.e))).toEqual([0, -1000]);
  await page.keyboard.press('Escape'); await page.evaluate(() => window.__atlas!.flushSave());
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(2);
  await expect(page.getByTestId('world-layer').locator('[data-world-id]')).toHaveCount(1);
});

test('invalid import is atomic and reports the error without overwriting the atlas', async ({ page }) => {
  const before = await page.evaluate(() => window.__atlas!.count);
  page.on('dialog', dialog => dialog.accept());
  await page.getByTestId('import-file').setInputFiles({ name: 'corrupt.atlas.json', mimeType: 'application/json', buffer: Buffer.from('{"type":"atlas-infinite","version":999,"records":[]}') });
  await expect(page.getByRole('alert')).toContainText('Formato Atlas não reconhecido');
  expect(await page.evaluate(() => window.__atlas!.count)).toBe(before);
});

test('reordering the resident scene preserves hidden scales and supports undo', async ({ page }) => {
  const before = await page.evaluate(() => [...window.__atlas!.doc.records.keys()]);
  const resident = await page.evaluate(() => [...window.__atlas!.baseline.keys()]);
  await page.evaluate(() => { const e = window.__atlas!; e.api!.updateScene({ elements: [...e.api!.getSceneElements()].reverse() }); });
  await expect.poll(() => page.evaluate(() => [...window.__atlas!.doc.records.keys()][0])).toBe(resident[resident.length - 1]);
  expect(await page.evaluate(() => window.__atlas!.count)).toBe(24);
  await page.evaluate(() => window.__atlas!.undo());
  expect(await page.evaluate(() => [...window.__atlas!.doc.records.keys()])).toEqual(before);
});

test('stress navigation to 20000 binary levels never emits nonfinite SVG attributes', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  for (const octaves of [20000, -40000, 20000]) { await page.evaluate(n => window.__atlas!.zoom(n), octaves); await page.waitForTimeout(100); }
  await expect(page.getByTestId('zoom-label')).toHaveText('100%');
  const svg = await page.getByTestId('world-layer').innerHTML();
  expect(svg).not.toMatch(/(?:="|,|\s)(?:NaN|[-+]?Infinity)(?:"|,|\s)/);
  expect(errors).toEqual([]);
});
