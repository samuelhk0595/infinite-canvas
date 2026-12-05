import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

// Run against `npm run preview`, not the dev server or diagnostic API.
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
mkdirSync('.local', { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.ATLAS_URL ?? 'http://127.0.0.1:4173');
  await page.getByTestId('world-layer').getByText('UM UNIVERSO DE IDEIAS').waitFor();
  assert.equal(await page.evaluate(() => window.__atlas), undefined, 'Production must not expose the diagnostic API');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: '.local/production-overview.png' });
  await page.getByRole('button', { name: '04 4. Profundidade 1200' }).click();
  await page.getByTestId('world-layer').getByText('ALÉM DO PONTO FLUTUANTE').waitFor();
  assert.match(await page.getByTestId('zoom-label').innerText(), /10\^361/);
  await page.screenshot({ path: '.local/production-depth1200.png' });
  await page.keyboard.press('r');
  await page.mouse.move(450, 570); await page.mouse.down();
  await page.mouse.move(620, 620, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(200);
  assert.match(await page.locator('.canvas-status').innerText(), /25 elementos/);
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar atlas', exact: true }).click();
  const download = await pending;
  const data = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.equal(data.type, 'atlas-infinite');
  assert.equal(data.records.length, 25);
  assert.equal(data.records.at(-1).e, -1200);
  await page.getByRole('status').filter({ hasText: 'Salvo neste navegador' }).waitFor();
  await page.reload();
  await page.getByTestId('world-layer').getByText('ALÉM DO PONTO FLUTUANTE').waitFor();
  assert.match(await page.locator('.canvas-status').innerText(), /25 elementos/);
  // Reproduce the original font failure against the optimized bundle, with no
  // diagnostic API: import a normal text, then use actual wheel events.
  page.on('dialog', dialog => dialog.accept());
  await page.getByTestId('import-file').setInputFiles({ name: 'font.excalidraw', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'excalidraw', files: {}, elements: [{ id: 'font-smoke', type: 'text', x: -10, y: -12, width: 15, height: 23, text: 'H', originalText: 'H', fontFamily: 2, fontSize: 20, lineHeight: 1.15, textAlign: 'left', verticalAlign: 'top', autoResize: true, strokeColor: '#000000' }] })) });
  await page.getByTestId('world-layer').getByText('H', { exact: true }).waitFor();
  await page.mouse.move(582, 533);
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -360); await page.waitForTimeout(50); }
  const screenshotOptions = { style: '.excalidraw,.canvas-caption,.bottom-controls,.canvas-status,.navigation-hint {visibility:hidden!important}' };
  const image = PNG.sync.read(await page.screenshot(screenshotOptions));
  let anchor;
  const dark = (x, y) => image.data[(y * image.width + x) * 4] < 30;
  for (let y = 260; y < 780 && !anchor; y += 2) for (let x = 300; x < 950 && !anchor; x += 2) {
    if ([-3, 0, 3].every(dy => [-3, 0, 3].every(dx => dark(x + dx, y + dy)))) anchor = { x, y };
  }
  assert.ok(anchor, 'Native H must paint solid ink before extreme zoom');
  await page.mouse.move(anchor.x + 0.5, anchor.y + 0.5);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -360); await page.waitForTimeout(50); }
  await page.locator('[data-vector-text]').waitFor();
  const zoomed = PNG.sync.read(await page.screenshot({ ...screenshotOptions, path: '.local/production-vector-font.png' }));
  const offset = (anchor.y * zoomed.width + anchor.x) * 4;
  assert.deepEqual(Array.from(zoomed.data.slice(offset, offset + 3)), [0, 0, 0], 'Ink must not move or disappear at 2^16');
  assert.equal(await page.getByRole('alert').count(), 0);
  const raster = new PNG({ width: 64, height: 64 });
  for (let i = 0; i < raster.data.length; i += 4) { raster.data[i] = 240; raster.data[i + 1] = 32; raster.data[i + 2] = 64; raster.data[i + 3] = 255; }
  const dataURL = `data:image/png;base64,${PNG.sync.write(raster).toString('base64')}`;
  await page.getByTestId('import-file').setInputFiles({ name: 'image.excalidraw', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'excalidraw', files: { raster: { id: 'raster', dataURL, mimeType: 'image/png', created: 1 } }, elements: [{ id: 'image-smoke', type: 'image', x: -64, y: -64, width: 128, height: 128, fileId: 'raster', status: 'saved', scale: [-1, 1], roundness: { type: 2 } }] })) });
  await page.locator('[data-world-id="image-smoke"] image').waitFor();
  await page.getByRole('status').filter({ hasText: 'Salvo neste navegador' }).waitFor();
  const initialImageDownload = page.waitForEvent('download'); await page.getByRole('button', { name: 'Exportar atlas', exact: true }).click();
  const initialImage = JSON.parse(readFileSync(await (await initialImageDownload).path(), 'utf8'));
  await page.mouse.move(550.5, 501.5);
  for (let i = 0; i < 110; i++) { await page.mouse.wheel(0, -4320); await page.waitForTimeout(20); }
  await page.locator('[data-image-flat]').waitFor();
  const painted = PNG.sync.read(await page.screenshot({ ...screenshotOptions, path: '.local/production-vector-image.png' }));
  const imageOffset = (501 * painted.width + 550) * 4;
  assert.deepEqual([...painted.data.slice(imageOffset, imageOffset + 3)], [240, 32, 64], 'Extreme zoom must paint image pixels, not a proxy');
  const imageDownload = page.waitForEvent('download'); await page.getByRole('button', { name: 'Exportar atlas', exact: true }).click();
  const savedImage = JSON.parse(readFileSync(await (await imageDownload).path(), 'utf8'));
  assert.ok(savedImage.camera.e < -1200); assert.equal(savedImage.files.raster.dataURL, dataURL);
  assert.deepEqual(savedImage.records, initialImage.records, 'Navigation must not change the settled imported image');
  assert.equal(savedImage.records[0].element.width, 128);
  await page.getByRole('status').filter({ hasText: 'Salvo neste navegador' }).waitFor(); await page.reload();
  await page.locator('[data-image-flat]').waitFor();
  const reloaded = PNG.sync.read(await page.screenshot(screenshotOptions));
  assert.deepEqual([...reloaded.data.slice(imageOffset, imageOffset + 3)], [240, 32, 64]);
  assert.equal(await page.getByRole('alert').count(), 0); assert.equal(await page.evaluate(() => window.__atlas), undefined);
  assert.deepEqual(errors, []);
  console.log('Production smoke passed: editing at 2^1200, export/reload, real-wheel glyph/image pixels, rounded image assets preserved, no diagnostic API or page errors.');
} finally {
  await browser.close();
}
