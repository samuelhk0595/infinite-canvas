import { describe, expect, it } from 'vitest';
import { add, sub, fromNumber, toNumber, shift, equal, pack, unpack, compare, dyadic, MAX_BITS } from './dyadic';
import { homeCamera, zoomAt, worldAt, screenAt, pan } from './camera';
import { captureElement, emptyDocument, projectElement, scaleGeometry, DocumentHistory, sceneProjection, inViewport, type Element } from './document';
import { deserialize, serialize } from './persistence';
import { clipSegment, clipPolygon } from './clipping';

function rectangle(id = 'a'): Element {
  return { id, type: 'rectangle', x: -100, y: -50, width: 200, height: 100, angle: 0, strokeColor: '#343a40', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: null } as Element;
}
const view = { width: 1200, height: 800 };
describe('exact binary coordinates', () => {
  it('round-trips normal and subnormal doubles', () => {
    for (const value of [0, 1, -1, 0.1, Math.PI, Number.MIN_VALUE, Number.MAX_VALUE, 1e-300, -1e300]) expect(toNumber(fromNumber(value))).toBe(value);
  });
  it('preserves 1 + 2^-20000 and cancels before rounding', () => {
    const tiny = shift(fromNumber(3), -20000);
    const sum = add(fromNumber(1), tiny);
    expect(equal(sub(sum, fromNumber(1)), tiny)).toBe(true);
    expect(toNumber(sub(sum, fromNumber(1)), -20000)).toBe(3);
    expect(unpack(pack(sum))).toEqual(sum);
  });
  it('compares gigantic and microscopic positive/negative values', () => {
    expect(compare(shift(fromNumber(1), 20000), shift(fromNumber(1), -20000))).toBe(1);
    expect(compare(shift(fromNumber(-1), 20000), fromNumber(-1))).toBe(-1);
  });
  it('refuses pathological allocations explicitly instead of losing position', () => {
    expect(() => add(dyadic(1n, MAX_BITS + 1), fromNumber(1))).toThrow('precisão');
    expect(() => fromNumber(Infinity)).toThrow();
    expect(() => unpack(['wat', 1])).toThrow();
  });
});
describe('camera invariants', () => {
  it('keeps the exact cursor anchor on each of 2000 off-center zooms', () => {
    let camera = homeCamera();
    for (let i = 0; i < 2000; i++) {
      const p = { x: 100 + (i * 37) % 1000, y: 100 + (i * 53) % 600 };
      const before = worldAt(camera, p, view);
      camera = zoomAt(camera, 0.8, p, view);
      const after = worldAt(camera, p, view);
      expect(equal(before.x, after.x)).toBe(true);
      expect(equal(before.y, after.y)).toBe(true);
      expect(camera.z).toBeGreaterThanOrEqual(1); expect(camera.z).toBeLessThan(2);
    }
    expect(camera.e).toBeLessThan(-1500);
  });
  it('supports both ±20000 binary levels and returns home exactly at center', () => {
    const center = { x: 600, y: 400 };
    let camera = zoomAt(homeCamera(), 20000, center, view);
    expect(camera.e).toBe(-20000);
    camera = zoomAt(camera, -40000, center, view);
    expect(camera.e).toBe(20000);
    expect(zoomAt(camera, 20000, center, view)).toEqual(homeCamera());
  });
  it('pans by a pixel at a microscopic depth near a huge position', () => {
    const camera = { ...homeCamera(), x: fromNumber(1e100), e: -20000 };
    const after = pan(camera, 1, 0);
    expect(toNumber(sub(camera.x, after.x), -20000)).toBe(1);
    expect(screenAt(after, { x: camera.x, y: camera.y }, view).x).toBe(601);
  });
});
describe('canonical document', () => {
  it('camera movement never rewrites stored geometry', () => {
    const doc = emptyDocument();
    doc.records.set('a', captureElement(rectangle(), doc.camera));
    const record = doc.records.get('a');
    for (let e = -2000; e <= 2000; e += 5) { doc.camera = { ...homeCamera(), e }; sceneProjection(doc, view, e); }
    expect(doc.records.get('a')).toBe(record);
    expect(record!.element.width).toBe(200);
  });
  it('projects/captures every dimensional field without scaling image crop or lineHeight', () => {
    const text = { ...rectangle(), type: 'text', text: 'Olá', originalText: 'Olá', fontSize: 20, lineHeight: 1.25, fontFamily: 2, containerId: null, textAlign: 'left', verticalAlign: 'top', autoResize: true } as Element;
    const record = captureElement(text, homeCamera());
    const camera = { ...homeCamera(), e: -3 };
    const projected = projectElement(record, camera, 1);
    expect((projected as any).fontSize).toBe(160);
    expect((projected as any).lineHeight).toBe(1.25);
    expect(captureElement(projected, camera, record).element.width).toBe(200);
    const arrow = { ...rectangle(), type: 'arrow', points: [[0, 0], [100, 20]], startBinding: { elementId: 'shape', focus: 0.3, gap: 5 }, endBinding: null, startArrowhead: null, endArrowhead: 'arrow', elbowed: true, fixedSegments: [{ index: 1, start: [0, 0], end: [50, 0] }] } as unknown as Element;
    const scaled = scaleGeometry(arrow, 4) as any;
    expect(scaled.startBinding).toEqual({ elementId: 'shape', focus: 0.3, gap: 20 });
    expect(scaled.fixedSegments[0].end).toEqual([200, 0]);
    const image = { ...rectangle(), type: 'image', scale: [-1, 1], crop: { x: 10, y: 20, width: 30, height: 40, naturalWidth: 100, naturalHeight: 100 } } as unknown as Element;
    expect((scaleGeometry(image, 10) as any).crop).toEqual((image as any).crop);
  });
  it('isolates canonical arrays and image crop metadata from native SDK mutations', () => {
    const image = { ...rectangle(), type: 'image', scale: [-1, 1], crop: { x: 10, y: 20, width: 30, height: 40, naturalWidth: 100, naturalHeight: 100 }, groupIds: ['group'] } as unknown as Element;
    const record = captureElement(image, homeCamera());
    const projected = projectElement(record, homeCamera(), 1) as any;
    projected.crop.x = 99; projected.groupIds.push('changed');
    expect((record.element as any).crop.x).toBe(10);
    expect(record.element.groupIds).toEqual(['group']);
  });
  it('culls by bounds, not origins, preserving giant enclosing shapes', () => {
    const doc = emptyDocument();
    const r = captureElement(rectangle(), doc.camera);
    doc.camera = { ...homeCamera(), e: -20000 };
    expect(inViewport(r, doc.camera, view)).toBe(true);
    doc.records.set(r.id, r);
    expect(sceneProjection(doc, view, 1)).toHaveLength(0); // context, not unsafe editor geometry
    expect(doc.records.size).toBe(1);
  });
  it('includes a left-going line whose origin is outside the viewport', () => {
    const line = { ...rectangle(), type: 'line', x: 1000, y: 0, width: 2000, height: 0, points: [[0, 0], [-2000, 0]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null } as unknown as Element;
    expect(inViewport(captureElement(line, homeCamera()), homeCamera(), view)).toBe(true);
  });
  it('round-trips independent elements at ±20000, bookmarks and files', () => {
    const doc = emptyDocument();
    for (const e of [-20000, -1000, 0, 1000, 20000]) {
      const el = rectangle(`e${e}`);
      doc.records.set(el.id, captureElement(el, { ...homeCamera(), e }));
    }
    doc.camera = { ...homeCamera(), e: -20000 };
    doc.bookmarks.push({ id: 'b', name: 'Profundo', camera: doc.camera });
    const restored = deserialize(serialize(doc));
    expect(serialize(restored)).toEqual(serialize(doc));
    expect(sceneProjection(restored, view, 1).map(el => el.id)).toEqual(['e-20000']);
  });
  it('rejects corrupt imports atomically', () => {
    const doc = emptyDocument(); doc.records.set('a', captureElement(rectangle(), doc.camera));
    const data = JSON.parse(serialize(doc)); data.records[0].e = 1.5;
    expect(() => deserialize(JSON.stringify(data))).toThrow();
    data.records[0].e = 0; data.records.push(data.records[0]);
    expect(() => deserialize(JSON.stringify(data))).toThrow();
  });
  it('undo and redo are independent of camera/culling', () => {
    const doc = emptyDocument(), history = new DocumentHistory();
    history.begin(doc.records);
    doc.records.set('a', captureElement(rectangle(), doc.camera)); history.commit(doc.records);
    doc.camera = { ...homeCamera(), e: -20000 };
    doc.records = history.undo(doc.records);
    expect(doc.records.size).toBe(0);
    sceneProjection(doc, view, 3);
    expect(history.canRedo).toBe(true);
    doc.records = history.redo(doc.records);
    expect(doc.records.get('a')!.e).toBe(0);
  });
});
describe('huge geometry clipping', () => {
  it('clips a segment with endpoints ±2^20000 to ordinary pixels', () => {
    const big = shift(fromNumber(1), 20000);
    expect(clipSegment({ x: { ...big, n: -big.n }, y: fromNumber(0) }, { x: big, y: fromNumber(0) }, [-500, -300, 500, 300])).toEqual([-500, 0, 500, 0]);
  });
  it('clips huge polygons without flattening their coordinates', () => {
    const n = shift(fromNumber(-1), 20000), p = shift(fromNumber(1), 20000);
    const clipped = clipPolygon([{ x: n, y: n }, { x: p, y: n }, { x: p, y: p }, { x: n, y: p }], [-10, -5, 10, 5]);
    expect(clipped).toHaveLength(4);
    expect(clipped.every(([x, y]) => Math.abs(x) === 10 && Math.abs(y) === 5)).toBe(true);
  });
  it('clips diagonals exactly and rejects disjoint segments', () => {
    expect(clipSegment({ x: fromNumber(-1000), y: fromNumber(-1000) }, { x: fromNumber(1000), y: fromNumber(1000) }, [-10, -5, 10, 5])).toEqual([-5, -5, 5, 5]);
    expect(clipSegment({ x: fromNumber(-100), y: fromNumber(20) }, { x: fromNumber(100), y: fromNumber(20) }, [-10, -5, 10, 5])).toBeNull();
  });
});
