import { useEffect, useRef, useState, memo } from 'react';
import { exportToSvg, getCommonBounds } from '@excalidraw/excalidraw';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { add, sub, shift, fromNumber, toNumber } from '../engine/dyadic';
import { screenAt, type Camera, type Viewport } from '../engine/camera';
import { inViewport, projectElement, type WorldElement, type InfiniteDocument } from '../engine/document';
import { clipSegment, clipPolygon, type ExactPoint } from '../engine/clipping';
import { VectorText } from './VectorText';
import { WorldImage } from './WorldImage';
import { AsyncCache } from '../engine/async-cache';
import { useRetrySignal, type ErrorReporter } from './resource-retry';

interface Template { html: string; bounds: [number, number, number, number] }
interface TemplateKey { assets: (BinaryFiles[string] | undefined)[]; support: readonly WorldElement[] }
const keys = new WeakMap<WorldElement, TemplateKey>();
const cache = new AsyncCache<TemplateKey, Template>({ entries: 600, weight: 16 * 2 ** 20, concurrency: 4, weigh: template => template.html.length * 2 + 128 });
async function template(record: WorldElement, files: BinaryFiles, support: readonly WorldElement[]): Promise<Template> {
  const assets = [record, ...support].filter(r => r.element.type === 'image').map(r => r.element.type === 'image' && r.element.fileId ? files[r.element.fileId] : undefined);
  let key = keys.get(record);
  if (!key || key.assets.length !== assets.length || key.assets.some((asset, i) => asset !== assets[i]) || key.support.length !== support.length || key.support.some((r, i) => r !== support[i])) { key = { assets, support }; keys.set(record, key); }
  return cache.get(key, async () => {
    const el = structuredClone({ ...record.element, frameId: null, isDeleted: false as const });
    // Invisible dependencies preserve bound-text masks and container layout without
    // painting them twice. All are projected into THIS element's native scale.
    const elements = [el, ...support.map(r => ({ ...projectElement(r, { x: record.x, y: record.y, e: record.e, z: 1 }, 0), frameId: null, opacity: 0, isDeleted: false as const }))];
    const svg = await exportToSvg({
      elements, files, exportPadding: 4, skipInliningFonts: true,
      appState: { exportBackground: false, exportWithDarkMode: false, frameRendering: { enabled: true, clip: false, name: false, outline: true } },
    });
    const bounds = getCommonBounds(elements);
    return { html: svg.innerHTML, bounds: [bounds[0] - 4, bounds[1] - 4, Number(svg.getAttribute('width')), Number(svg.getAttribute('height'))] as Template['bounds'] };
  });
}
const NativeShape = memo(function NativeShape({ record, camera, view, files, support, onError }: { record: WorldElement; camera: Camera; view: Viewport; files: BinaryFiles; support: readonly WorldElement[]; onError: ErrorReporter }) {
  const [image, setImage] = useState<Template | null>(null);
  const previousId = useRef(record.id), lastError = useRef(''), retry = useRetrySignal();
  const supportKey = support.map(r => `${r.id}:${r.revision}`).join('|');
  useEffect(() => {
    let alive = true;
    if (previousId.current !== record.id) setImage(null);
    previousId.current = record.id;
    template(record, files, support).then(t => { if (alive) { setImage(t); if (lastError.current) { onError('', lastError.current); lastError.current = ''; } } }).catch(error => { if (alive) { lastError.current = `Falha ao renderizar ${record.id}: ${String(error)}`; onError(lastError.current); } });
    return () => { alive = false; };
  }, [record, files, onError, supportKey, retry]);
  if (!image) return null;
  const s = 2 ** (record.e - camera.e) * camera.z;
  const p = screenAt(camera, { x: add(record.x, shift(fromNumber(image.bounds[0]), record.e)), y: add(record.y, shift(fromNumber(image.bounds[1]), record.e)) }, view);
  return <svg data-world-id={record.id} x={p.x} y={p.y} width={image.bounds[2] * s} height={image.bounds[3] * s} viewBox={`0 0 ${image.bounds[2]} ${image.bounds[3]}`} overflow="visible" dangerouslySetInnerHTML={{ __html: image.html }} />;
});

function relative(record: WorldElement, camera: Camera, x: number, y: number): ExactPoint {
  return {
    x: shift(sub(add(record.x, shift(fromNumber(x), record.e)), camera.x), -camera.e),
    y: shift(sub(add(record.y, shift(fromNumber(y), record.e)), camera.y), -camera.e),
  };
}
/** Exact clipping for context that is too large for a browser transform. These are
 * read-only LOD fragments, NEVER inserted into the document or editor history. */
function GiantShape({ record, camera, view }: { record: WorldElement; camera: Camera; view: Viewport }) {
  const el = record.element, z = camera.z;
  const w = view.width / z, h = view.height / z;
  const stroke = el.strokeWidth * 2 ** (record.e - camera.e) * z;
  const opacity = el.opacity / 100;
  const s = 2 ** (record.e - camera.e);
  const x1 = toNumber(shift(sub(record.x, camera.x), -camera.e)) * z + view.width / 2;
  const y1 = toNumber(shift(sub(record.y, camera.y), -camera.e)) * z + view.height / 2;
  const x2 = toNumber(relative(record, camera, el.width, 0).x) * z + view.width / 2;
  const y2 = toNumber(relative(record, camera, 0, el.height).y) * z + view.height / 2;
  const clampX = (n: number) => Math.max(-1, Math.min(view.width + 1, n));
  const clampY = (n: number) => Math.max(-1, Math.min(view.height + 1, n));
  const pieces: React.ReactNode[] = [];
  const solid = el.backgroundColor !== 'transparent';
  if (el.type === 'rectangle' && el.angle === 0) {
    if (solid) pieces.push(<rect key="fill" x={clampX(x1)} y={clampY(y1)} width={Math.max(0, clampX(x2) - clampX(x1))} height={Math.max(0, clampY(y2) - clampY(y1))} fill={el.backgroundColor} />);
    // Clip thick axis-aligned borders as rectangles; avoid Infinity in SVG attrs.
    const half = el.strokeWidth / 2;
    const rect = (key: string, left: number, top: number, right: number, bottom: number) => {
      const a = relative(record, camera, left, top), b = relative(record, camera, right, bottom);
      const lx = clampX(toNumber(a.x) * z + view.width / 2), ly = clampY(toNumber(a.y) * z + view.height / 2);
      const rx = clampX(toNumber(b.x) * z + view.width / 2), ry = clampY(toNumber(b.y) * z + view.height / 2);
      pieces.push(<rect key={key} x={lx} y={ly} width={Math.max(0, rx - lx)} height={Math.max(0, ry - ly)} fill={el.strokeColor} />);
    };
    rect('top', -half, -half, el.width + half, half);
    rect('bottom', -half, el.height - half, el.width + half, el.height + half);
    rect('left', -half, -half, half, el.height + half);
    rect('right', el.width - half, -half, el.width + half, el.height + half);
  } else {
    // Stable local polygon/path for other giant vectors. Ellipses use a 128-segment LOD.
    let points: readonly (readonly number[])[] = [];
    let closed = false;
    if ('points' in el) points = el.points;
    else if (el.type === 'diamond') { points = [[el.width / 2, 0], [el.width, el.height / 2], [el.width / 2, el.height], [0, el.height / 2]]; closed = true; }
    else if (el.type === 'ellipse') { points = Array.from({ length: 128 }, (_, i) => [el.width / 2 * (1 + Math.cos(i * Math.PI / 64)), el.height / 2 * (1 + Math.sin(i * Math.PI / 64))]); closed = true; }
    else { points = [[0, 0], [el.width, 0], [el.width, el.height], [0, el.height]]; closed = true; }
    const cos = Math.cos(el.angle), sin = Math.sin(el.angle);
    const extrema = points.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
    const cx = 'points' in el && points.length ? (extrema[0] + extrema[2]) / 2 : el.width / 2;
    const cy = 'points' in el && points.length ? (extrema[1] + extrema[3]) / 2 : el.height / 2;
    const rotated = points.map(([x, y]) => relative(record, camera, cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos));
    if (solid && closed) {
      const polygon = clipPolygon(rotated, [-w / 2, -h / 2, w / 2, h / 2]);
      if (polygon.length) pieces.push(<polygon key="fill" points={polygon.map(([x, y]) => `${x * z + view.width / 2},${y * z + view.height / 2}`).join(' ')} fill={el.backgroundColor} />);
    }
    const count = closed ? rotated.length : rotated.length - 1;
    for (let i = 0; i < count; i++) {
      const padding = Math.min(Number.isFinite(stroke) ? stroke / z : 1e6, 1e6);
      const clip = clipSegment(rotated[i], rotated[(i + 1) % rotated.length], [-w / 2 - padding, -h / 2 - padding, w / 2 + padding, h / 2 + padding]);
      if (clip) pieces.push(<line key={i} x1={clip[0] * z + view.width / 2} y1={clip[1] * z + view.height / 2} x2={clip[2] * z + view.width / 2} y2={clip[3] * z + view.height / 2} stroke={el.strokeColor} strokeWidth={Math.min(stroke || s, 4e6)} />);
    }
  }
  return <g data-context-id={record.id} opacity={opacity}>{pieces}</g>;
}
function FrameMask({ frame, camera, view, id, children }: { frame?: WorldElement; camera: Camera; view: Viewport; id: string; children: React.ReactNode }) {
  if (!frame || frame.element.isDeleted) return <>{children}</>;
  const a = screenAt(camera, frame, view);
  const b = screenAt(camera, { x: add(frame.x, shift(fromNumber(frame.element.width), frame.e)), y: add(frame.y, shift(fromNumber(frame.element.height), frame.e)) }, view);
  const x = Math.max(0, Math.min(view.width, a.x)), y = Math.max(0, Math.min(view.height, a.y));
  const right = Math.max(0, Math.min(view.width, b.x)), bottom = Math.max(0, Math.min(view.height, b.y));
  const clipId = `atlas-frame-${id}`;
  return <g><defs><clipPath id={clipId}><rect x={x} y={y} width={Math.max(0, right - x)} height={Math.max(0, bottom - y)} /></clipPath></defs><g clipPath={`url(#${clipId})`}>{children}</g></g>;
}
export function WorldLayer({ doc, view, editingTextId, onError }: { doc: InfiniteDocument; view: Viewport; editingTextId: string | null; onError: ErrorReporter }) {
  return <svg className="world-layer" data-testid="world-layer" width={view.width} height={view.height} aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    {[...doc.records.values()].filter(r => r.id !== editingTextId && inViewport(r, doc.camera, view)).map(record => {
      const s = 2 ** (record.e - doc.camera.e) * doc.camera.z;
      const size = Math.max(record.element.width, record.element.height, record.element.strokeWidth) * s;
      if (size < 0.3) return null;
      const supportIds = [...record.element.boundElements?.filter(b => b.type === 'text').map(b => b.id) ?? [], ...('containerId' in record.element && record.element.containerId ? [record.element.containerId] : [])];
      const support = supportIds.map(id => doc.records.get(id)).filter((r): r is WorldElement => !!r && !r.element.isDeleted && Math.abs(r.e - record.e) <= 16);
      const native = size < 2 ** 24 && s < 2 ** 20
        ? <NativeShape record={record} camera={doc.camera} view={view} files={doc.files} support={support} onError={onError} /> : null;
      // Text must never fall through to the generic giant bounding-box proxy:
      // retain the actual letter contours, including their holes and baselines.
      const shape = record.element.type === 'text'
        ? <VectorText record={record} camera={doc.camera} view={view} onError={onError}>{native}</VectorText>
        : record.element.type === 'image'
          ? <WorldImage record={record} camera={doc.camera} view={view} file={record.element.fileId ? doc.files[record.element.fileId] : undefined} onError={onError} />
          : native ?? <GiantShape record={record} camera={doc.camera} view={view} />;
      return <FrameMask key={record.id} id={record.id} frame={record.element.frameId ? doc.records.get(record.element.frameId) : undefined} camera={doc.camera} view={view}>{shape}</FrameMask>;
    })}
  </svg>;
}
