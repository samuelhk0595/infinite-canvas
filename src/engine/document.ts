import { generateNKeysBetween } from 'fractional-indexing';
import type { ExcalidrawElement, ExcalidrawElbowArrowElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { add, shift, fromNumber, sub, toNumber, compare, type Dyadic } from './dyadic';
import { homeCamera, type Camera, type Viewport } from './camera';

export type Element = ExcalidrawElement;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export interface WorldElement { id: string; x: Dyadic; y: Dyadic; e: number; element: Element; revision: number }
export interface Bookmark { id: string; name: string; camera: Camera }
export interface InfiniteDocument {
  name: string;
  records: Map<string, WorldElement>;
  files: BinaryFiles;
  camera: Camera;
  bookmarks: Bookmark[];
}
export function emptyDocument(): InfiniteDocument {
  return { name: 'Meu atlas', records: new Map(), files: {}, camera: homeCamera(), bookmarks: [] };
}
export function scaleGeometry(element: Element, s: number): Element {
  const result = {
    ...element,
    x: element.x * s, y: element.y * s,
    width: element.width * s, height: element.height * s,
    strokeWidth: element.strokeWidth * s,
    roundness: element.roundness?.type === 3 && element.roundness.value != null
      ? { ...element.roundness, value: element.roundness.value * s } : element.roundness,
  } as Mutable<Element>;
  if ('fontSize' in result) result.fontSize *= s;
  if ('points' in result) result.points = result.points.map(([x, y]) => [x * s, y * s]) as typeof result.points;
  if ('lastCommittedPoint' in result && result.lastCommittedPoint) result.lastCommittedPoint = result.lastCommittedPoint.map((v: number) => v * s) as typeof result.lastCommittedPoint;
  if ('startBinding' in result) {
    result.startBinding = result.startBinding ? { ...result.startBinding, gap: result.startBinding.gap * s } : null;
    result.endBinding = result.endBinding ? { ...result.endBinding, gap: result.endBinding.gap * s } : null;
  }
  if ('elbowed' in result && result.elbowed) {
    const elbow = result as Mutable<ExcalidrawElbowArrowElement>;
    elbow.fixedSegments = elbow.fixedSegments?.map(segment => ({ ...segment, start: segment.start.map((v: number) => v * s), end: segment.end.map((v: number) => v * s) })) as typeof elbow.fixedSegments;
  }
  return result;
}
export function cleanElement(element: Element): Element {
  const customData: Record<string, unknown> = { ...element.customData };
  const result = { ...element, customData };
  delete customData.__atlasEpoch;
  return result;
}
export function captureElement(element: Element, camera: Camera, previous?: WorldElement, baseline?: Element): WorldElement {
  const e = previous?.e ?? camera.e;
  const s = 2 ** (camera.e - e);
  const canonical = structuredClone({ ...cleanElement(scaleGeometry(element, s)), x: 0, y: 0, index: previous?.element.index ?? null });
  return {
    id: element.id,
    x: previous && baseline ? add(previous.x, shift(sub(fromNumber(element.x), fromNumber(baseline.x)), camera.e)) : add(camera.x, shift(fromNumber(element.x), camera.e)),
    y: previous && baseline ? add(previous.y, shift(sub(fromNumber(element.y), fromNumber(baseline.y)), camera.e)) : add(camera.y, shift(fromNumber(element.y), camera.e)),
    e, element: canonical, revision: (previous?.revision ?? 0) + 1,
  };
}
export function projectElement(record: WorldElement, camera: Camera, epoch: number): Element {
  const element = scaleGeometry(record.element, 2 ** (record.e - camera.e));
  return structuredClone({
    ...element,
    x: toNumber(sub(record.x, camera.x), camera.e),
    y: toNumber(sub(record.y, camera.y), camera.e),
    customData: { ...element.customData, __atlasEpoch: epoch },
    versionNonce: (record.element.versionNonce + epoch) & 0x7fffffff,
  });
}
const nativeBoundsCache = new WeakMap<Element, [number, number, number, number]>();
const worldBoundsCache = new WeakMap<WorldElement, [Dyadic, Dyadic, Dyadic, Dyadic]>();
const cameraBoundsCache = new WeakMap<Camera, Map<string, [Dyadic, Dyadic, Dyadic, Dyadic]>>();
/** Canonical records/elements are immutable; never use these caches for mutable SDK elements. */
export function localBounds(el: Element): [number, number, number, number] {
  const cached = nativeBoundsCache.get(el); if (cached) return cached;
  const points = 'points' in el && el.points.length ? el.points : [[0, 0], [el.width, el.height]];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const cos = Math.abs(Math.cos(el.angle)), sin = Math.abs(Math.sin(el.angle));
  const hx = ((maxX - minX) * cos + (maxY - minY) * sin) / 2;
  const hy = ((maxX - minX) * sin + (maxY - minY) * cos) / 2;
  const padding = Math.max(el.strokeWidth * 4, el.type === 'arrow' ? 32 : 4);
  const bounds: [number, number, number, number] = [cx - hx - padding, cy - hy - padding, cx + hx + padding, cy + hy + padding];
  nativeBoundsCache.set(el, bounds); return bounds;
}
function worldBounds(record: WorldElement): [Dyadic, Dyadic, Dyadic, Dyadic] {
  const cached = worldBoundsCache.get(record); if (cached) return cached;
  const [x1, y1, x2, y2] = localBounds(record.element);
  const x = (v: number) => add(record.x, shift(fromNumber(v), record.e));
  const y = (v: number) => add(record.y, shift(fromNumber(v), record.e));
  const bounds: [Dyadic, Dyadic, Dyadic, Dyadic] = [x(x1), y(y1), x(x2), y(y2)];
  worldBoundsCache.set(record, bounds); return bounds;
}
export function relativeBounds(record: WorldElement, camera: Camera): [number, number, number, number] {
  const [x1, y1, x2, y2] = worldBounds(record);
  return [toNumber(sub(x1, camera.x), camera.e), toNumber(sub(y1, camera.y), camera.e), toNumber(sub(x2, camera.x), camera.e), toNumber(sub(y2, camera.y), camera.e)];
}
export function inViewport(record: WorldElement, camera: Camera, viewport: Viewport, padding = 100): boolean {
  if (record.element.isDeleted) return false;
  const key = `${viewport.width}:${viewport.height}:${padding}`;
  let cache = cameraBoundsCache.get(camera);
  if (!cache) { cache = new Map(); cameraBoundsCache.set(camera, cache); }
  let view = cache.get(key);
  if (!view) {
    const w = shift(fromNumber(viewport.width / (2 * camera.z) + padding), camera.e), h = shift(fromNumber(viewport.height / (2 * camera.z) + padding), camera.e);
    view = [sub(camera.x, w), sub(camera.y, h), add(camera.x, w), add(camera.y, h)]; cache.set(key, view);
  }
  const [x1, y1, x2, y2] = worldBounds(record);
  return compare(x2, view[0]) >= 0 && compare(x1, view[2]) <= 0 && compare(y2, view[1]) >= 0 && compare(y1, view[3]) <= 0;
}
export function editable(record: WorldElement, camera: Camera): boolean {
  const s = 2 ** (record.e - camera.e), el = record.element;
  if (s < 1 / 256 || s > 256 || ('fontSize' in el && el.fontSize * s < 1) || Math.max(Math.abs(el.width * s), Math.abs(el.height * s)) >= 100_000) return false;
  const x = toNumber(sub(record.x, camera.x), camera.e), y = toNumber(sub(record.y, camera.y), camera.e);
  return Math.max(Math.abs(x), Math.abs(y)) < 100_000;
}
export function dependencies(el: Element): string[] {
  return [el.frameId, ...el.boundElements?.map(b => b.id) ?? [],
    ...('containerId' in el ? [el.containerId] : []),
    ...('startBinding' in el ? [el.startBinding?.elementId, el.endBinding?.elementId] : []),
  ].filter((id): id is string => !!id);
}
export function sceneProjection(doc: InfiniteDocument, view: Viewport, epoch: number): Element[] {
  const loaded = new Set<string>(), groups = new Set<string>();
  const eligible = new Map<string, WorldElement>(), groupMembers = new Map<string, string[]>(), frameChildren = new Map<string, string[]>();
  const queue: string[] = [];
  const enqueue = (id: string) => { if (eligible.has(id) && !loaded.has(id)) { loaded.add(id); queue.push(id); } };
  for (const r of doc.records.values()) {
    if (r.element.isDeleted || !editable(r, doc.camera)) continue;
    eligible.set(r.id, r);
    for (const g of r.element.groupIds) { const members = groupMembers.get(g) ?? []; members.push(r.id); groupMembers.set(g, members); }
    if (r.element.frameId) { const children = frameChildren.get(r.element.frameId) ?? []; children.push(r.id); frameChildren.set(r.element.frameId, children); }
    if (inViewport(r, doc.camera, view)) { enqueue(r.id); r.element.groupIds.forEach(g => groups.add(g)); }
  }
  // Only groups of visible seeds expand, as before; dependencies/frame children
  // then use a work queue. Every eligible record/edge is visited a bounded number of times.
  for (const group of groups) for (const id of groupMembers.get(group) ?? []) enqueue(id);
  for (let i = 0; i < queue.length; i++) {
    const r = eligible.get(queue[i])!;
    for (const id of dependencies(r.element)) enqueue(id);
    for (const id of frameChildren.get(r.id) ?? []) enqueue(id);
  }
  const records = [...doc.records.values()].filter(r => loaded.has(r.id));
  // The Map is canonical z-order. SDK indices are projection-local bookkeeping;
  // disjoint scales can have identical native indices without changing the document.
  const indices = generateNKeysBetween(null, null, records.length);
  return records.map((r, i) => ({ ...projectElement(r, doc.camera, epoch), index: indices[i] as Element['index'] }));
}
/** Ignore cache/history bookkeeping; only user-visible document fields count. */
export function elementSignature(element: Element): string {
  const { version: _v, versionNonce: _n, updated: _u, index: _i, ...rest } = cleanElement(element);
  return JSON.stringify(rest);
}

export class DocumentHistory {
  private undoStack: Map<string, WorldElement>[] = [];
  private redoStack: Map<string, WorldElement>[] = [];
  private pending: Map<string, WorldElement> | null = null;
  get canUndo() { return !!this.pending || this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  begin(records: Map<string, WorldElement>) { this.pending ??= new Map(records); }
  commit(records: Map<string, WorldElement>) {
    if (!this.pending) return;
    const previousOrder = [...this.pending.keys()];
    if (this.pending.size !== records.size || [...records].some(([id, r], index) => this.pending!.get(id) !== r || previousOrder[index] !== id)) {
      this.undoStack.push(this.pending);
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.redoStack = [];
    }
    this.pending = null;
  }
  undo(records: Map<string, WorldElement>) {
    this.commit(records);
    const previous = this.undoStack.pop();
    if (!previous) return records;
    this.redoStack.push(new Map(records));
    return new Map(previous);
  }
  redo(records: Map<string, WorldElement>) {
    this.commit(records);
    const next = this.redoStack.pop();
    if (!next) return records;
    this.undoStack.push(new Map(records));
    return new Map(next);
  }
  clear() { this.undoStack = []; this.redoStack = []; this.pending = null; }
}
