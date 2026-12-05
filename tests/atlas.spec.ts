import { test, expect, type Page } from '@playwright/test';

async function ready(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await expect(page.getByTestId('world-layer').locator('[data-world-id]')).toHaveCount(6);
}
async function blank(page: Page) {
  await page.evaluate(() => window.__atlas!.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} })));
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(0);
}
async function draw(page: Page, key: string, start = { x: 430, y: 370 }, end = { x: 620, y: 500 }) {
  await page.keyboard.press(key);
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(150);
}
const records = (page: Page) => page.evaluate(() => JSON.stringify([...window.__atlas!.doc.records.values()], (_, value) => typeof value === 'bigint' ? value.toString() : value));

test('demo, deep bookmarks and presentation do not modify the document', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await ready(page);
  const before = await records(page);
  await page.getByRole('button', { name: '04 4. Profundidade 1200' }).click();
  await expect(page.getByTestId('zoom-label')).toContainText('10^361');
  await expect(page.getByTestId('world-layer')).toContainText('ALÉM DO PONTO FLUTUANTE');
  await page.getByRole('button', { name: 'Voltar à origem', exact: true }).click();
  await expect(page.getByTestId('zoom-label')).toHaveText('100%');
  expect(await records(page)).toBe(before);
  await page.getByRole('button', { name: 'Apresentar vistas' }).click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.presentation-bar')).toContainText('2/4');
  await page.keyboard.press('Escape');
  await expect(page.locator('.presentation-bar')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('real rectangle drawing, selection, delete and global undo/redo', async ({ page }) => {
  await ready(page); await blank(page);
  await draw(page, 'r');
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(1);
  await expect(page.getByTestId('world-layer').locator('[data-world-id]')).toHaveCount(1);
  const width = await page.evaluate(() => [...window.__atlas!.doc.records.values()][0].element.width);
  expect(width).toBeGreaterThan(150);
  await page.keyboard.press('Delete');
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(1);
  await page.getByRole('button', { name: 'Aproximar', exact: true }).click();
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(0);
});

test('wheel crosses native limits, anchors the cursor and leaves canonical geometry unchanged', async ({ page }) => {
  await ready(page); await blank(page); await draw(page, 'r');
  await page.keyboard.press('Escape');
  const before = await records(page);
  const initial = await page.evaluate(async () => {
    const path = '/src/engine/camera.ts'; const { worldAt } = await import(path);
    const e = window.__atlas!; return worldAt(e.doc.camera, { x: 570, y: 450 }, e.view);
  });
  await page.mouse.move(570, 516);
  for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, -360); await page.waitForTimeout(35); }
  await expect.poll(() => page.evaluate(() => window.__atlas!.doc.camera.e)).toBeLessThan(-15);
  const anchorError = await page.evaluate(async anchor => {
    const path = '/src/engine/camera.ts'; const { screenAt } = await import(path);
    const e = window.__atlas!; const p = screenAt(e.doc.camera, anchor, e.view); return Math.hypot(p.x - 570, p.y - 450);
  }, initial);
  expect(anchorError).toBeLessThan(0.001);
  expect(await records(page)).toBe(before);
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 360); await page.waitForTimeout(35); }
  await expect.poll(() => page.evaluate(() => window.__atlas!.doc.camera.e)).toBeGreaterThan(15);
  expect(await records(page)).toBe(before);
});

test('edit at ±2000 levels, reload IndexedDB, return and undo at another depth', async ({ page }) => {
  await ready(page); await blank(page);
  await draw(page, 'r');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const e = window.__atlas!; e.bookmark('Normal'); e.zoom(2000); e.bookmark('Micro'); });
  await draw(page, 'o', { x: 400, y: 350 }, { x: 580, y: 480 });
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(2);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const e = window.__atlas!; e.zoom(-4000); e.bookmark('Macro'); });
  await draw(page, 'd', { x: 460, y: 370 }, { x: 640, y: 520 });
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(3);
  expect(await page.evaluate(() => [...window.__atlas!.doc.records.values()].map(r => r.e).sort((a, b) => a - b))).toEqual([-2000, 0, 2000]);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const e = window.__atlas!; e.home(); e.undo(); });
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(2);
  await page.evaluate(() => window.__atlas!.redo());
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(3);
  await page.evaluate(() => window.__atlas!.flushSave());
  const before = await records(page);
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  expect(await records(page)).toBe(before);
  await page.getByRole('button', { name: /02 Micro/ }).click();
  await expect.poll(() => page.evaluate(() => window.__atlas!.doc.camera.e)).toBe(-2000);
  await expect(page.getByTestId('world-layer').locator('[data-world-id]')).toHaveCount(1);
});

test('text, free drawing and arrow tools render and persist at a deep scale', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await ready(page); await blank(page);
  await page.evaluate(() => window.__atlas!.zoom(1200));
  await draw(page, 'a', { x: 420, y: 360 }, { x: 650, y: 430 });
  await page.keyboard.press('Escape');
  await draw(page, 'p', { x: 430, y: 530 }, { x: 650, y: 580 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('t'); await page.mouse.click(440, 650);
  await page.keyboard.type('Texto na profundidade 1200'); await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(3);
  await expect(page.getByTestId('world-layer')).toContainText('Texto na profundidade 1200');
  const types = await page.evaluate(() => [...window.__atlas!.doc.records.values()].filter(r => !r.element.isDeleted).map(r => r.element.type));
  expect(types.sort()).toEqual(['arrow', 'freedraw', 'text']);
  await page.evaluate(() => window.__atlas!.flushSave());
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await expect(page.getByTestId('world-layer')).toContainText('Texto na profundidade 1200');
  expect(errors).toEqual([]);
});

test('export/import preserves the entire atlas, not only the editable view', async ({ page }) => {
  await ready(page);
  const before = await records(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar atlas', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.atlas\.json$/);
  const file = await download.path();
  await blank(page);
  await page.getByTestId('import-file').setInputFiles(file!);
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(24);
  expect(await records(page)).toBe(before);
});

test('hand panning then drawing uses the correct exact origin', async ({ page }) => {
  await ready(page); await blank(page); await draw(page, 'r'); await page.keyboard.press('Escape');
  const before = await records(page);
  await page.keyboard.down('Space'); await page.mouse.move(750, 600); await page.mouse.down();
  await page.mouse.move(850, 640, { steps: 10 }); await page.mouse.up(); await page.keyboard.up('Space');
  await page.waitForTimeout(150);
  expect(await records(page)).toBe(before);
  expect(await page.evaluate(() => window.__atlas!.doc.camera.x.n.toString())).not.toBe('0');
  await draw(page, 'r', { x: 500, y: 550 }, { x: 620, y: 650 });
  await expect.poll(() => page.evaluate(() => window.__atlas!.count)).toBe(2);
});
