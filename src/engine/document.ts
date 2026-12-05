import { generateNKeysBetween } from 'fractional-indexing';
import type { ExcalidrawElement, ExcalidrawElbowArrowElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { add, shift, fromNumber, sub, toNumber, type Dyadic } from './dyadic';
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
export function captureElement(element: Element, camera: Camera, previous?: WorldElement): WorldElement {
  const e = previous?.e ?? camera.e;
  const s = 2 ** (camera.e - e);
  const canonical = structuredClone({ ...cleanElement(scaleGeometry(element, s)), x: 0, y: 0, index: previous?.element.index ?? null });
  return {
    id: element.id,
    x: add(camera.x, shift(fromNumber(element.x), camera.e)),
    y: add(camera.y, shift(fromNumber(element.y), camera.e)),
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
/** Conservative bounds in native element units, including rotation and decoration. */
export function localBounds(el: Element): [number, number, number, number] {
  const points = 'points' in el && el.points.length ? el.points : [[0, 0], [el.width, el.height]];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const cos = Math.abs(Math.cos(el.angle)), sin = Math.abs(Math.sin(el.angle));
  const hx = ((maxX - minX) * cos + (maxY - minY) * sin) / 2;
  const hy = ((maxX - minX) * sin + (maxY - minY) * cos) / 2;
  const padding = Math.max(el.strokeWidth * 4, el.type === 'arrow' ? 32 : 4);
  return [cx - hx - padding, cy - hy - padding, cx + hx + padding, cy + hy + padding];
}
export function relativeBounds(record: WorldElement, camera: Camera): [number, number, number, number] {
  const [x1, y1, x2, y2] = localBounds(record.element);
  const x = (v: number) => toNumber(sub(add(record.x, shift(fromNumber(v), record.e)), camera.x), camera.e);
  const y = (v: number) => toNumber(sub(add(record.y, shift(fromNumber(v), record.e)), camera.y), camera.e);
  return [x(x1), y(y1), x(x2), y(y2)];
}
export function inViewport(record: WorldElement, camera: Camera, viewport: Viewport, padding = 100): boolean {
  if (record.element.isDeleted) return false;
  const [x1, y1, x2, y2] = relativeBounds(record, camera);
  const w = viewport.width / (2 * camera.z) + padding, h = viewport.height / (2 * camera.z) + padding;
  return x2 >= -w && x1 <= w && y2 >= -h && y1 <= h;
}
export function editable(record: WorldElement, camera: Camera): boolean {
  const s = 2 ** (record.e - camera.e), el = record.element;
  const x = toNumber(sub(record.x, camera.x), camera.e), y = toNumber(sub(record.y, camera.y), camera.e);
  return s >= 1 / 256 && s <= 256 && Math.max(Math.abs(x), Math.abs(y), Math.abs(el.width * s), Math.abs(el.height * s)) < 100_000 && (!('fontSize' in el) || el.fontSize * s >= 1);
}
export function dependencies(el: Element): string[] {
  return [el.frameId, ...el.boundElements?.map(b => b.id) ?? [],
    ...('containerId' in el ? [el.containerId] : []),
    ...('startBinding' in el ? [el.startBinding?.elementId, el.endBinding?.elementId] : []),
  ].filter((id): id is string => !!id);
}
export function sceneProjection(doc: InfiniteDocument, view: Viewport, epoch: number): Element[] {
  const loaded = new Set<string>();
  const groups = new Set<string>();
  for (const r of doc.records.values()) if (inViewport(r, doc.camera, view) && editable(r, doc.camera)) {
    loaded.add(r.id); r.element.groupIds.forEach(g => groups.add(g));
  }
  // Load dependencies and group/frame peers where representable. Far-away targets stay canonical.
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of doc.records.values()) {
      if (r.element.isDeleted || !editable(r, doc.camera)) continue;
      if (loaded.has(r.id)) {
        for (const id of dependencies(r.element)) {
          const dependency = doc.records.get(id);
          if (dependency && !dependency.element.isDeleted && editable(dependency, doc.camera) && !loaded.has(id)) { loaded.add(id); changed = true; }
        }
      } else if (r.element.groupIds.some(g => groups.has(g)) || (r.element.frameId && loaded.has(r.element.frameId))) {
        loaded.add(r.id); changed = true;
      }
    }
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
