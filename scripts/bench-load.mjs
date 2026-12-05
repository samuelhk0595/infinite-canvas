import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { dirname } from 'node:path';

const output = process.argv.find(a => a.startsWith('--output='))?.slice(9) ?? '.local/load-results.json';
const quick = process.argv.includes('--quick');
const selectedCase = process.argv.find(a => a.startsWith('--case='))?.slice(7);
const cases = (quick ? [
  { name: 'mixed-1000', count: 1000, visible: 100, kind: 'mixed', steps: 24 },
  { name: 'long-text-5000', chars: 5000, kind: 'text', steps: 12 },
  { name: 'shared-images-200', count: 200, visible: 200, kind: 'image', steps: 24 },
] : [
  { name: 'mixed-100', count: 100, visible: 100, kind: 'mixed', steps: 80 },
  { name: 'mixed-1000', count: 1000, visible: 100, kind: 'mixed', steps: 80 },
  { name: 'mixed-5000', count: 5000, visible: 100, kind: 'mixed', steps: 80 },
  { name: 'mixed-20000', count: 20000, visible: 100, kind: 'mixed', steps: 40 },
  { name: 'shared-images-200', count: 200, visible: 200, kind: 'image', steps: 80 },
  { name: 'unique-images-64', count: 64, visible: 64, kind: 'unique', steps: 60 },
  { name: 'long-text-500', chars: 500, kind: 'text', steps: 24 },
  { name: 'long-text-5000', chars: 5000, kind: 'text', steps: 24 },
  { name: 'long-text-5000-depth1200', chars: 5000, kind: 'text', depth: 1200, steps: 16 },
  { name: 'image-depth-12', count: 1, visible: 1, kind: 'extreme', depth: 12, steps: 24 },
  { name: 'image-depth-16', count: 1, visible: 1, kind: 'extreme', depth: 16, steps: 24 },
  { name: 'image-depth-1200', count: 1, visible: 1, kind: 'extreme', depth: 1200, steps: 24 },
  { name: 'image-depth-20000', count: 1, visible: 1, kind: 'extreme', depth: 20000, steps: 24 },
  { name: 'rounded-image-edge-20000', count: 1, visible: 1, kind: 'rounded', depth: 20000, steps: 24 },
]).filter(({ name }) => !selectedCase || name === selectedCase);
if (!cases.length) throw new Error(`Unknown benchmark case: ${selectedCase}`);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = { version: 1, mode: 'Vite development, headless Chrome, sequential workloads', at: new Date().toISOString(), browser: browser.version(), workloads: [] };
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))];
try {
  for (const workload of cases) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.ATLAS_URL ?? 'http://127.0.0.1:5173');
    await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
    const cdp = await context.newCDPSession(page);
    await page.evaluate(async workload => {
      const e = window.__atlas;
      const sdk = await import('/node_modules/.vite/deps/@excalidraw_excalidraw.js');
      const { emptyDocument, captureElement } = await import('/src/engine/document.ts');
      const { homeCamera } = await import('/src/engine/camera.ts');
      const { fromNumber } = await import('/src/engine/dyadic.ts');
      const { textOutlines } = await import('/src/engine/text-outlines.ts');
      const doc = emptyDocument();
      const [text] = sdk.convertToExcalidrawElements([{ type: 'text', x: 0, y: 0, text: 'H', fontSize: 20, fontFamily: 2, strokeColor: '#000000' }]);
      const [image] = sdk.convertToExcalidrawElements([{ type: 'image', x: 0, y: 0, width: 32, height: 32, fileId: 'asset-0', status: 'saved', scale: [1, 1] }]);
      const makeAsset = id => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
        const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(128, 128);
        let seed = 42 + id;
        for (let i = 0; i < pixels.data.length; i += 4) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          pixels.data[i] = seed & 255; pixels.data[i + 1] = seed >>> 8 & 255; pixels.data[i + 2] = seed >>> 16 & 255; pixels.data[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0); ctx.fillStyle = '#0a78dc'; if (workload.kind === 'rounded') ctx.fillRect(0, 0, 128, 128); else ctx.fillRect(48, 48, 32, 32);
        return { id: `asset-${id}`, dataURL: canvas.toDataURL(), mimeType: 'image/png', created: 1 };
      };
      if (workload.kind === 'text') {
        const el = { ...text, id: 'paragraph', text: 'H'.repeat(workload.chars), originalText: 'H'.repeat(workload.chars), width: text.width * workload.chars };
        doc.records.set(el.id, captureElement(el, homeCamera()));
        doc.camera = { x: fromNumber(2.5), y: fromNumber(10), e: -40, z: 1 };
        await textOutlines(doc.records.get(el.id).element);
      } else {
        const assetCount = workload.kind === 'unique' ? workload.count : 1;
        for (let i = 0; i < assetCount; i++) { const file = makeAsset(i); doc.files[file.id] = file; }
        for (let i = 0; i < workload.count; i++) {
          const isImage = workload.kind !== 'mixed' || i % 2 === 0;
          const x = workload.kind === 'rounded' ? -40 : workload.kind === 'extreme' ? -16 : i < workload.visible ? -530 + (i % 20) * 55 : 1e6 + i * 50;
          const y = workload.kind === 'rounded' ? -40 : workload.kind === 'extreme' ? -16 : i < workload.visible ? -300 + Math.floor(i / 20) * 45 : 1e4;
          const el = isImage ? { ...image, ...(workload.kind === 'rounded' ? { width: 80, height: 80, roundness: { type: 2 } } : {}), id: `img-${i}`, x, y, fileId: `asset-${workload.kind === 'unique' ? i : 0}` } : { ...text, id: `txt-${i}`, x, y, text: `L${i % 10}`, originalText: `L${i % 10}`, fontSize: 12, width: 20, height: 14 };
          doc.records.set(el.id, captureElement(el, homeCamera()));
        }
      }
      if (workload.depth) doc.camera.e = -workload.depth;
      if (workload.kind === 'rounded') { doc.camera.x = fromNumber(-32); doc.camera.y = fromNumber(-36); }
      e.replace(doc); e.history.clear();
      window.benchSnapshot = () => JSON.stringify([...e.doc.records.values()], (_, v) => typeof v === 'bigint' ? v.toString() : v);
      window.longTasks = [];
      window.benchObserver = new PerformanceObserver(list => window.longTasks.push(...list.getEntries().map(t => t.duration)));
      window.benchObserver.observe({ type: 'longtask', buffered: false });
    }, workload);
    await page.waitForTimeout(1200);
    const report = await page.evaluate(async workload => {
      const e = window.__atlas, before = window.benchSnapshot(), sync = [], frames = [];
      window.longTasks = [];
      const start = performance.now();
      for (let i = 0; i < workload.steps; i++) {
        const t = performance.now(); e.zoom(i % 16 < 8 ? 0.125 : -0.125); sync.push(performance.now() - t);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        frames.push(performance.now() - t);
      }
      return { sync, frames, duration: performance.now() - start, canonicalUnchanged: before === window.benchSnapshot(), longTasks: window.longTasks, alerts: [...document.querySelectorAll('[role=alert]')].map(el => el.textContent), nodes: document.querySelectorAll('.world-layer *').length, imageHrefBytes: [...document.querySelectorAll('.world-layer image')].reduce((sum, el) => sum + (el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '').length, 0) };
    }, workload);
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const row = { ...workload, syncMedianMs: percentile(report.sync, .5), syncP95Ms: percentile(report.sync, .95), frameMedianMs: percentile(report.frames, .5), frameP95Ms: percentile(report.frames, .95), durationMs: report.duration, longTasks: report.longTasks.length, worstLongTaskMs: Math.max(0, ...report.longTasks), retainedJSHeapMiB: heap.usedSize / 2 ** 20, canonicalUnchanged: report.canonicalUnchanged, nodes: report.nodes, imageHrefBytes: report.imageHrefBytes, alerts: report.alerts, errors };
    await page.addStyleTag({ content: '.excalidraw,.canvas-caption,.bottom-controls,.canvas-status,.navigation-hint {visibility:hidden!important}' });
    const point = await page.evaluate(async kind => {
      const e = window.__atlas, top = document.querySelector('.canvas-stage').getBoundingClientRect().top;
      if (kind === 'text' || kind === 'rounded') return { x: Math.floor(e.view.width / 2) + (kind === 'rounded' ? 100 : 0), y: Math.floor(e.view.height / 2 + top) };
      const { screenAt } = await import('/src/engine/camera.ts'); const { add, shift, fromNumber } = await import('/src/engine/dyadic.ts');
      let best = null, distance = Infinity;
      for (const r of e.doc.records.values()) if (r.element.type === 'image') {
        const p = screenAt(e.doc.camera, { x: add(r.x, shift(fromNumber(r.element.width / 2), r.e)), y: add(r.y, shift(fromNumber(r.element.height / 2), r.e)) }, e.view);
        const d = Math.hypot(p.x - e.view.width / 2, p.y - e.view.height / 2);
        if (d < distance) { distance = d; best = { x: Math.floor(p.x), y: Math.floor(p.y + top) }; }
      }
      return best;
    }, workload.kind);
    const png = PNG.sync.read(await page.screenshot());
    const offset = (point.y * png.width + point.x) * 4, actual = [...png.data.slice(offset, offset + 3)];
    const expected = workload.kind === 'text' ? [0, 0, 0] : [10, 120, 220];
    row.inkPresent = actual.every((value, i) => Math.abs(value - expected[i]) <= 2); row.sampleRGB = actual;
    if (process.argv.includes('--verify') && (!row.inkPresent || !row.canonicalUnchanged || row.errors.length || row.alerts.length)) process.exitCode = 1;
    results.workloads.push(row); console.log(JSON.stringify(row));
    await context.close();
  }
  if (!quick && !selectedCase) {
    const context = await browser.newContext(), page = await context.newPage();
    await page.goto(process.env.ATLAS_URL ?? 'http://127.0.0.1:5173');
    await page.waitForFunction(() => window.__atlas?.api && window.__atlas.epoch >= 1);
    results.projections = await page.evaluate(async () => {
      const { convertToExcalidrawElements } = await import('/node_modules/.vite/deps/@excalidraw_excalidraw.js');
      const { captureElement, emptyDocument, sceneProjection } = await import('/src/engine/document.ts');
      const { homeCamera } = await import('/src/engine/camera.ts');
      const [template] = convertToExcalidrawElements([{ type: 'rectangle', x: 0, y: 0, width: 20, height: 20 }]);
      const rows = [];
      for (const order of ['reverse', 'forward']) {
        const doc = emptyDocument(), count = 1000;
        for (let i = 0; i < count; i++) {
          const el = { ...template, id: `chain-${i}`, x: i === count - 1 ? 0 : 60000, boundElements: i ? [{ id: `chain-${i - 1}`, type: 'arrow' }] : [] };
          doc.records.set(el.id, captureElement(el, homeCamera()));
        }
        if (order === 'forward') doc.records = new Map([...doc.records].reverse());
        sceneProjection(doc, { width: 1200, height: 800 }, 1);
        const durations = []; let loaded = 0;
        for (let i = 0; i < 5; i++) { const start = performance.now(); loaded = sceneProjection(doc, { width: 1200, height: 800 }, i + 2).length; durations.push(performance.now() - start); }
        rows.push({ order, count, loaded, durationsMs: durations });
      }
      return rows;
    });
    console.log(JSON.stringify({ projections: results.projections })); await context.close();
  }
} finally {
  await browser.close(); mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(results, null, 2));
  console.log(`Saved ${output}`);
}
