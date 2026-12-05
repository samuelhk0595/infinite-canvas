import { test, expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

async function setup(page: Page, family: number, text = 'H', depth = 0) {
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await page.evaluate(async ({ family, text, depth }) => {
    const e = window.__atlas!;
    await e.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} }));
    e.zoom(depth);
    const sdkPath = '/node_modules/.vite/deps/@excalidraw_excalidraw.js';
    const { convertToExcalidrawElements } = await import(sdkPath);
    e.addElements(convertToExcalidrawElements([{ id: 'font-test', type: 'text', x: -10, y: -12, text, fontSize: 20, fontFamily: family, strokeColor: '#000000' }], { regenerateIds: false }));
    const path = '/src/engine/text-outlines.ts'; const { textOutlines } = await import(path);
    await textOutlines(e.doc.records.get('font-test')!.element);
  }, { family, text, depth });
  await page.evaluate(() => document.fonts.ready);
}
async function hideEditor(page: Page) {
  await page.addStyleTag({ content: '.excalidraw,.canvas-caption,.bottom-controls,.canvas-status,.navigation-hint {visibility:hidden!important}' });
}
const pixel = (image: PNG, x: number, y: number) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3));
async function inkAnchor(page: Page) {
  const image = PNG.sync.read(await page.screenshot());
  // Find ink safely inside a stroke, not a box, antialiased edge or editor handle.
  for (let y = 260; y < 780; y += 2) for (let x = 300; x < 950; x += 2) {
    let ink = true;
    for (const dy of [-3, 0, 3]) for (const dx of [-3, 0, 3]) if (pixel(image, x + dx, y + dy).some(c => c > 30)) ink = false;
    if (ink) return { x, y };
  }
  throw new Error('The native text did not paint any solid ink');
}
const snapshot = (page: Page) => page.evaluate(() => JSON.stringify(window.__atlas!.doc.records.get('font-test'), (_, v) => typeof v === 'bigint' ? v.toString() : v));

for (const family of [1, 2, 3, 5, 6, 7, 8, 9]) {
  test(`font ${family}: native ink stays anchored through 2^1200 without deletion`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await setup(page, family); await hideEditor(page);
    await page.evaluate(() => window.__atlas!.zoom(4));
    await expect(page.locator('[data-world-id="font-test"] text')).toHaveCount(1);
    const anchor = await inkAnchor(page), before = await snapshot(page);
    let level = 4;
    for (const next of [8, 12, 20, 40, 1200]) {
      await page.evaluate(({ delta, anchor }) => window.__atlas!.zoom(delta, { x: anchor.x + 0.5, y: anchor.y + 0.5 - 66 }), { delta: next - level, anchor });
      await expect(page.locator('[data-world-id="font-test"][data-vector-text]')).toHaveCount(1);
      const image = PNG.sync.read(await page.screenshot());
      expect(pixel(image, anchor.x, anchor.y)).toEqual([0, 0, 0]);
      level = next;
    }
    expect(await snapshot(page)).toBe(before);
    await page.evaluate(() => window.__atlas!.home());
    await expect(page.getByTestId('world-layer')).toContainText('H');
    expect(await snapshot(page)).toBe(before);
    expect(errors).toEqual([]);
  });
}

test('very small and very large canonical font sizes remain visible at an ordinary screen size', async ({ page }) => {
  await setup(page, 2); await hideEditor(page);
  await page.evaluate(() => window.__atlas!.zoom(4));
  const anchor = await inkAnchor(page);
  for (const exponent of [30, -30]) {
    await page.evaluate(async exponent => {
      const e = window.__atlas!, r = e.doc.records.get('font-test')!;
      const path = '/src/engine/document.ts'; const { scaleGeometry } = await import(path);
      e.doc.records.set(r.id, { ...r, e: exponent, element: scaleGeometry(r.element, 2 ** (r.e - exponent)), revision: r.revision + 1 });
      e.project();
    }, exponent);
    await expect(page.locator('[data-vector-text]')).toHaveCount(1);
    expect(pixel(PNG.sync.read(await page.screenshot()), anchor.x, anchor.y)).toEqual([0, 0, 0]);
  }
});

test('accented multiline, rotated and centered text retains its ink under the cursor', async ({ page }) => {
  await setup(page, 5, 'AÇÃO\nidéia');
  await page.evaluate(() => {
    const e = window.__atlas!, elements = e.api!.getSceneElements().map(el => ({ ...el, angle: 0.3, textAlign: 'center' }));
    e.api!.updateScene({ elements: elements as any });
  });
  await page.waitForTimeout(100); await hideEditor(page);
  await page.evaluate(() => window.__atlas!.zoom(3));
  const anchor = await inkAnchor(page), before = await snapshot(page);
  await page.evaluate(anchor => window.__atlas!.zoom(1200, { x: anchor.x + 0.5, y: anchor.y + 0.5 - 66 }), anchor);
  await expect(page.locator('[data-vector-text]')).toHaveCount(1);
  expect(pixel(PNG.sync.read(await page.screenshot()), anchor.x, anchor.y)).toEqual([0, 0, 0]);
  expect(await snapshot(page)).toBe(before);
});

test('curved glyph edges and holes remain distinct instead of turning into a bounding box', async ({ page }) => {
  await setup(page, 2, 'O'); await hideEditor(page);
  await page.evaluate(async () => {
    const e = window.__atlas!, r = e.doc.records.get('font-test')!;
    const a = '/src/engine/text-outlines.ts', b = '/src/engine/dyadic.ts';
    const { textOutlines } = await import(a), { add, shift, fromNumber } = await import(b);
    const outline = await textOutlines(r.element);
    const p = outline.glyphs[0].contours[0][0].points[0]; // outer right edge of O
    e.navigate({ x: add(r.x, shift(fromNumber(p.x), r.e)), y: add(r.y, shift(fromNumber(p.y), r.e)), e: -1200, z: 1 });
  });
  await expect(page.locator('[data-vector-text] path')).not.toHaveCount(0);
  let image = PNG.sync.read(await page.screenshot());
  expect(pixel(image, 482, 533)).toEqual([0, 0, 0]);
  expect(pixel(image, 682, 533)).toEqual([248, 247, 244]);
  await page.evaluate(async () => {
    const e = window.__atlas!, r = e.doc.records.get('font-test')!;
    const path = '/src/engine/dyadic.ts'; const { add, shift, fromNumber } = await import(path);
    e.navigate({ x: add(r.x, shift(fromNumber(r.element.width / 2), r.e)), y: add(r.y, shift(fromNumber(10), r.e)), e: -1200, z: 1 });
  });
  image = PNG.sync.read(await page.screenshot());
  expect(pixel(image, 582, 533)).toEqual([248, 247, 244]); // actual counter/hole, not solid box
});

test('resizing text at global depth 1200 and zooming further preserves the resized font', async ({ page }) => {
  await setup(page, 2, 'H', 1200);
  await page.evaluate(() => {
    const e = window.__atlas!; e.zoom(3);
    e.api!.updateScene({ appState: { selectedElementIds: { 'font-test': true } } });
  });
  const corner = await page.evaluate(() => {
    const e = window.__atlas!, el = e.api!.getSceneElements()[0];
    return { x: (el.x + el.width) * e.doc.camera.z + e.view.width / 2 + 4, y: (el.y + el.height) * e.doc.camera.z + e.view.height / 2 + 66 + 4 };
  });
  await page.mouse.move(corner.x, corner.y); await page.mouse.down();
  await page.mouse.move(corner.x + 80, corner.y + 80, { steps: 12 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window.__atlas!.doc.records.get('font-test')!.element as any).fontSize)).toBeGreaterThan(20);
  await page.keyboard.press('Escape'); await hideEditor(page);
  const anchor = await inkAnchor(page), before = await snapshot(page);
  await page.evaluate(anchor => window.__atlas!.zoom(40, { x: anchor.x + 0.5, y: anchor.y + 0.5 - 66 }), anchor);
  await expect(page.locator('[data-vector-text]')).toHaveCount(1);
  expect(pixel(PNG.sync.read(await page.screenshot()), anchor.x, anchor.y)).toEqual([0, 0, 0]);
  expect(await snapshot(page)).toBe(before);
  await page.evaluate(() => window.__atlas!.flushSave());
  await page.reload(); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await hideEditor(page); await expect(page.locator('[data-vector-text]')).toHaveCount(1);
  expect(pixel(PNG.sync.read(await page.screenshot()), anchor.x, anchor.y)).toEqual([0, 0, 0]);
  expect(await snapshot(page)).toBe(before);
});

test('an unsupported emoji does not erase supported letters or collapse their spacing', async ({ page }) => {
  await setup(page, 2, 'H😀H'); await hideEditor(page); await page.evaluate(() => window.__atlas!.zoom(4));
  const anchor = await inkAnchor(page), before = await snapshot(page);
  const spacing = await page.evaluate(async () => {
    const path = '/src/engine/text-outlines.ts'; const { textOutlines } = await import(path);
    const outline = await textOutlines(window.__atlas!.doc.records.get('font-test')!.element);
    const left = (glyph: any) => Math.min(...glyph.contours.flat().flatMap((s: any) => s.points.map((p: any) => p.x)));
    return { complete: outline.complete, glyphs: outline.glyphs.length, gap: left(outline.glyphs[1]) - left(outline.glyphs[0]) };
  });
  expect(spacing.complete).toBe(false); expect(spacing.glyphs).toBe(2); expect(spacing.gap).toBeGreaterThan(25);
  await page.evaluate(anchor => window.__atlas!.zoom(1200, { x: anchor.x + .5, y: anchor.y + .5 - 66 }), anchor);
  await expect(page.locator('[data-vector-text] path')).not.toHaveCount(0);
  expect(pixel(PNG.sync.read(await page.screenshot()), anchor.x, anchor.y)).toEqual([0, 0, 0]);
  await expect(page.getByRole('alert')).toContainText('glifos'); expect(await snapshot(page)).toBe(before);
});

test('offscreen glyphs in an 8000-character paragraph do not exhaust the viewport subdivision budget', async ({ page }) => {
  await setup(page, 2, 'H'.repeat(8000)); await hideEditor(page); await page.evaluate(() => window.__atlas!.zoom(4));
  const anchor = await inkAnchor(page), before = await snapshot(page);
  await page.evaluate(async anchor => {
    const e = window.__atlas!; e.zoom(1200, { x: anchor.x + .5, y: anchor.y + .5 - 66 });
    for (let i = 0; i < 40; i++) { e.zoom(i % 2 ? -.25 : .25); await new Promise(requestAnimationFrame); }
  }, anchor);
  await expect(page.locator('[data-vector-text] path')).not.toHaveCount(0);
  expect(pixel(PNG.sync.read(await page.screenshot()), anchor.x, anchor.y)).toEqual([0, 0, 0]);
  await expect(page.getByRole('alert')).toHaveCount(0); expect(await snapshot(page)).toBe(before);
});

test('a failed font request can be retried without editing or reloading the document', async ({ page }) => {
  await page.route('**/font-manifest.json', route => route.abort());
  await page.goto('/'); await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
  await page.evaluate(async () => {
    const e = window.__atlas!; await e.importText(JSON.stringify({ type: 'excalidraw', elements: [], files: {} }));
    const sdkPath = '/node_modules/.vite/deps/@excalidraw_excalidraw.js', dyadicPath = '/src/engine/dyadic.ts';
    const { convertToExcalidrawElements } = await import(sdkPath), { fromNumber } = await import(dyadicPath);
    e.addElements(convertToExcalidrawElements([{ id: 'font-test', type: 'text', x: 0, y: 0, text: 'H', fontSize: 20, fontFamily: 2, strokeColor: '#000000' }], { regenerateIds: false }));
    e.navigate({ x: fromNumber(2.5), y: fromNumber(10), e: -40, z: 1 });
  });
  await expect(page.getByRole('alert')).toContainText('preparar'); const before = await snapshot(page);
  await page.unroute('**/font-manifest.json');
  await page.getByRole('alert').getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('[data-vector-text] path')).not.toHaveCount(0); await expect(page.getByRole('alert')).toHaveCount(0); await hideEditor(page);
  expect(pixel(PNG.sync.read(await page.screenshot()), 582, 533)).toEqual([0, 0, 0]); expect(await snapshot(page)).toBe(before);
});
