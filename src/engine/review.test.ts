import { describe, expect, it } from 'vitest';
import { dyadic, toNumber, ratio, fromNumber, add, shift } from './dyadic';
import { captureElement, emptyDocument, sceneProjection, type Element } from './document';
import { homeCamera, zoomAt } from './camera';
import { deserialize, serialize, MAX_BOOKMARKS } from './persistence';
import { AsyncCache } from './async-cache';
import { imageHeaderSize } from './image-resources';
import { projectImage } from './image-projection';
const rectangle = (id = 'a'): Element => ({ id, type: 'rectangle', x: 0, y: 0, width: 20, height: 20, angle: 0, strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: null } as Element);
const view = { width: 1200, height: 800 };
describe('review regressions', () => {
  it('rounds subnormal boundaries and avoids intermediate ratio overflow', () => {
    expect(toNumber(dyadic(3n, -1076))).toBe(Number.MIN_VALUE);
    expect(toNumber(dyadic(1n, -1075))).toBe(0);
    expect(toNumber(dyadic(3n, -1075))).toBe(Number.MIN_VALUE * 2);
    expect(toNumber(dyadic(-3n, -1076))).toBe(-Number.MIN_VALUE);
    expect(toNumber(dyadic((1n << 54n) + 3n, -54))).toBe(1 + Number.EPSILON);
    expect(ratio(dyadic(1n, 1024), dyadic(3n, -1))).toBeCloseTo((2 ** 1023 / 3) * 4, -292);
    expect(Number.isFinite(ratio(dyadic(1n, 1024), dyadic(3n, -1)))).toBe(true);
    expect(ratio(dyadic(3n, -1076), fromNumber(1))).toBe(Number.MIN_VALUE);
  });
  it('normalizes fractional zoom cancellation and recovers legacy z=2 saves', () => {
    let camera = homeCamera();
    for (let i = 0; i < 1000; i++) {
      camera = zoomAt(camera, i % 2 ? -.25 : .25, { x: 600, y: 400 }, view);
      expect(camera.z).toBeGreaterThanOrEqual(1); expect(camera.z).toBeLessThan(2);
    }
    const raw = JSON.parse(serialize(emptyDocument())); raw.camera.z = 2; raw.camera.e = 1;
    expect(deserialize(JSON.stringify(raw)).camera).toEqual(homeCamera());
  });
  it('rejects malformed context records even when no element is editable', () => {
    const doc = emptyDocument(); doc.camera = { ...homeCamera(), e: -10 }; doc.records.set('a', captureElement(rectangle(), homeCamera()));
    const raw = JSON.parse(serialize(doc)); raw.records[0].element.boundElements = {};
    expect(() => deserialize(JSON.stringify(raw))).toThrow();
    raw.records[0].element = { ...rectangle(), type: 'text', text: {} };
    expect(() => deserialize(JSON.stringify(raw))).toThrow('Texto');
    raw.records[0].element = { ...rectangle(), type: 'line', points: [[0, 0], null] };
    expect(() => deserialize(JSON.stringify(raw))).toThrow('Pontos');
    raw.records[0].element = { ...rectangle(), type: 'image', fileId: 'f', status: 'saved', scale: [1, 0] };
    expect(() => deserialize(JSON.stringify(raw))).toThrow('Imagem');
  });
  it('rejects reserved asset keys without modifying dictionary prototypes', () => {
    const raw = JSON.parse(serialize(emptyDocument()));
    raw.files = JSON.parse('{"__proto__":{"id":"__proto__","dataURL":"data:image/png;base64,AA==","mimeType":"image/png","created":1}}');
    expect(() => deserialize(JSON.stringify(raw))).toThrow('Imagem');
    expect(Object.getPrototypeOf(deserialize(serialize(emptyDocument())).files)).toBeNull();
  });
  it('enforces the same bookmark boundary on writing and reading', () => {
    const doc = emptyDocument(); doc.bookmarks = Array.from({ length: MAX_BOOKMARKS }, (_, i) => ({ id: `${i}`, name: 'v', camera: homeCamera() }));
    expect(deserialize(serialize(doc)).bookmarks).toHaveLength(MAX_BOOKMARKS);
    doc.bookmarks.push(doc.bookmarks[0]); expect(() => serialize(doc)).toThrow('Limite');
  });
  it('loads reverse dependencies, cycles, visible groups and frame children in canonical order', () => {
    const doc = emptyDocument();
    for (let i = 0; i < 1500; i++) {
      const element = { ...rectangle(`${i}`), x: i === 1499 ? 0 : 60000, boundElements: [{ id: `${i ? i - 1 : 1499}`, type: 'arrow' }] } as Element;
      doc.records.set(element.id, captureElement(element, homeCamera()));
    }
    expect(sceneProjection(doc, view, 1).map(el => el.id)).toEqual([...doc.records.keys()]);
    const grouped = emptyDocument();
    for (const el of [{ ...rectangle('child'), x: 60000, frameId: 'frame' }, { ...rectangle('far'), x: 60000, groupIds: ['group'] }, { ...rectangle('frame'), groupIds: ['group'] }]) grouped.records.set(el.id, captureElement(el, homeCamera()));
    expect(sceneProjection(grouped, view, 1).map(el => el.id)).toEqual(['child', 'far', 'frame']);
  });
  it('does not expand groups belonging only to dependency-discovered elements', () => {
    const doc = emptyDocument();
    for (const el of [{ ...rectangle('seed'), boundElements: [{ id: 'dependency', type: 'arrow' }] }, { ...rectangle('dependency'), x: 60000, groupIds: ['hidden'] }, { ...rectangle('peer'), x: 60000, groupIds: ['hidden'] }]) doc.records.set(el.id, captureElement(el as Element, homeCamera()));
    expect(sceneProjection(doc, view, 1).map(el => el.id)).toEqual(['seed', 'dependency']);
  });
  it('projects giant image coverage and source pixels beside an exact huge origin', () => {
    const element = { ...rectangle(), type: 'image', width: 100, height: 100, fileId: 'f', status: 'saved', scale: [-1, 1], crop: { x: 20, y: 10, width: 40, height: 50, naturalWidth: 100, naturalHeight: 100 } } as unknown as Element;
    const record = captureElement(element, homeCamera()); record.x = shift(fromNumber(1), 20000);
    const camera = { x: add(record.x, fromNumber(25)), y: fromNumber(50), e: -20000, z: 1 };
    const projected = projectImage(record, camera, view, { width: 100, height: 100 });
    expect(projected.flat).toBe(true); expect(projected.polygon).toHaveLength(4);
    expect(projected.sourceAt({ x: 600, y: 400 })).toEqual({ x: 50, y: 35 });
    expect(projected.polygon.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });
  it('keeps exact rounded image corners, including the rational 3-4-5 arc at depth 20000', () => {
    const element = { ...rectangle(), type: 'image', width: 80, height: 80, roundness: { type: 2 }, fileId: 'f', status: 'saved', scale: [1, 1], crop: null } as unknown as Element;
    const record = captureElement(element, homeCamera());
    const outside = projectImage(record, { x: fromNumber(1), y: fromNumber(1), e: -1200, z: 1 }, view, { width: 64, height: 64 });
    expect(outside.polygon).toHaveLength(0);
    for (const depth of [12, 1200, 20000]) {
      const projected = projectImage(record, { x: fromNumber(8), y: fromNumber(4), e: -depth, z: 1 }, view, { width: 64, height: 64 });
      expect(projected.polygon.length).toBeGreaterThanOrEqual(3);
      expect(projected.polygon.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
      const bottom = Math.min(...projected.polygon.filter(p => Math.abs(p.y - 800) < .001).map(p => p.x));
      expect(bottom).toBeCloseTo(200 / 3, depth === 12 ? -1 : 2);
    }
  }, 20000);
  it('normalizes source coordinates before converting subnormal image geometry to doubles', () => {
    const element = { ...rectangle(), type: 'image', width: Number.MIN_VALUE, height: Number.MIN_VALUE, fileId: 'f', status: 'saved', scale: [1, 1], crop: null } as unknown as Element;
    const record = captureElement(element, homeCamera()), center = shift(fromNumber(Number.MIN_VALUE), -1);
    const projected = projectImage(record, { x: center, y: center, e: -1100, z: 1 }, view, { width: 128, height: 128 });
    expect(projected.sourceAt({ x: 600, y: 400 })).toEqual({ x: 64, y: 64 });
    expect(projected.sourceAt({ x: 700, y: 400 }).x).toBe(64 + 100 * 2 ** -19);
    expect(projected.flat).toBe(false); expect(projected.polygon).toHaveLength(4);
  });
  it('reads oversized PNG headers without allocating or decoding the declared image', () => {
    const header = new Uint8Array(24); header.set([137, 80, 78, 71]);
    const data = new DataView(header.buffer); data.setUint32(16, 50000); data.setUint32(20, 50000);
    expect(imageHeaderSize(header)).toEqual([50000, 50000]); expect(imageHeaderSize(new Uint8Array(0))).toBeNull();
  });
});
describe('weighted async LRU', () => {
  it('deduplicates pending work, bounds concurrency, and evicts by weight/LRU', async () => {
    const cache = new AsyncCache<string, string>({ entries: 2, weight: 5, concurrency: 1, weigh: value => value.length });
    let complete!: (v: string) => void, started = 0;
    const a = cache.get('a', () => new Promise<string>(resolve => { complete = resolve; started++; }));
    expect(cache.get('a', async () => 'wrong')).toBe(a);
    const b = cache.get('b', async () => { started++; return 'bbb'; });
    await Promise.resolve(); expect(started).toBe(1); complete('aa'); await a; await b;
    expect(cache.stats).toMatchObject({ pending: 0, active: 0, entries: 2, weight: 5 });
    await cache.get('a', async () => 'wrong'); await cache.get('c', async () => 'cc');
    expect(cache.stats.weight).toBe(4);
    expect(await cache.get('b', async () => 'new')).toBe('new');
  });
  it('does not retain rejections or duplicate pending work during eviction', async () => {
    const cache = new AsyncCache<string, string>({ entries: 1, weight: 3, concurrency: 1, weigh: value => value.length });
    await expect(cache.get('a', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(await cache.get('a', async () => 'ok')).toBe('ok');
    expect(await cache.get('large', async () => 'oversized')).toBe('oversized');
    expect(cache.stats).toMatchObject({ entries: 1, weight: 2, pending: 0 });
  });
});
