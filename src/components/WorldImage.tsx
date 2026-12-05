import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import type { Camera, Viewport } from '../engine/camera';
import { screenAt } from '../engine/camera';
import type { WorldElement } from '../engine/document';
import { acquireImage, ImageBudgetError, subscribeImageAvailability, type ImageResource } from '../engine/image-resources';
import { flatImageFill, imageCrop, paintImage, projectImage } from '../engine/image-projection';
import { imageCornerRadius } from '../engine/rounded-image';
import { rasterBudgetRevision, releaseRaster, reserveRaster, subscribeRasterBudget } from '../engine/raster-budget';
import { useRetrySignal, type ErrorReporter } from './resource-retry';

export function WorldImage({ record, camera, view, file, onError }: { record: WorldElement; camera: Camera; view: Viewport; file?: BinaryFiles[string]; onError: ErrorReporter }) {
  const el = record.element;
  if (el.type !== 'image') throw new Error('Expected image.');
  const [ready, setReady] = useState<{ file: BinaryFiles[string]; image: ImageResource } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null), drawError = useRef(''), geometryError = useRef('');
  const clipId = `atlas-image-${useId().replace(/:/g, '')}`, retry = useRetrySignal();
  const budgetRevision = useSyncExternalStore(subscribeRasterBudget, rasterBudgetRevision);
  useEffect(() => {
    if (!file) return;
    let active = true, running = false, failed = false, budgetBlocked = false, errorMessage = '';
    let lease: ReturnType<typeof acquireImage> | undefined;
    const load = () => {
      if (!active || running) return;
      running = true; lease?.release(); lease = acquireImage(file);
      lease.promise.then(image => {
        running = false; failed = budgetBlocked = false;
        if (active) { setReady({ file, image }); if (errorMessage) onError('', errorMessage); }
      }).catch(error => {
        running = false; failed = true; budgetBlocked = error instanceof ImageBudgetError;
        if (active) { errorMessage = `Imagem ${record.id}: ${String(error)}`; onError(errorMessage); }
      });
    };
    const unsubscribe = subscribeImageAvailability(() => { if (budgetBlocked) load(); });
    const manualRetry = () => { if (failed) load(); };
    window.addEventListener('online', manualRetry); window.addEventListener('atlas-retry-resources', manualRetry);
    load();
    return () => { active = false; unsubscribe(); lease?.release(); window.removeEventListener('online', manualRetry); window.removeEventListener('atlas-retry-resources', manualRetry); };
  }, [file, onError, record.id]);
  const image = ready?.file === file ? ready?.image : null;
  const scale = 2 ** (record.e - camera.e) * camera.z, p = screenAt(camera, record, view);
  const width = el.width * scale, height = el.height * scale;
  const extreme = Math.max(width, height, Math.abs(p.x), Math.abs(p.y)) > 16384 || !Number.isFinite(scale);
  const geometry = useMemo(() => {
    if (!extreme || !image || !el.width || !el.height) return null;
    try { const projection = projectImage(record, camera, view, image); return { projection, fill: projection.flat ? flatImageFill(image, projection) : '', error: '' }; }
    catch (error) { return { projection: null, fill: '', error: `Imagem ${record.id}: ${String(error)}` }; }
  }, [extreme, image, record, camera, view, retry]);
  const needsCanvas = !!geometry?.projection && !geometry.projection.flat && geometry.projection.polygon.length >= 3;
  useLayoutEffect(() => { const node = canvas.current; return () => { if (node) releaseRaster(node); }; }, [needsCanvas]);
  useLayoutEffect(() => {
    const node = canvas.current;
    if (!needsCanvas || !node || !image || !geometry?.projection) return;
    try {
      if (!reserveRaster(node, view.width, view.height)) throw new Error('Superfícies de imagens acima do orçamento agregado de 64 MiB. Reduza a sobreposição ou aproxime mais; os originais foram preservados.');
      paintImage(node, image, record, camera, view, geometry.projection);
      if (drawError.current) { onError('', drawError.current); drawError.current = ''; }
    } catch (error) { drawError.current = `Imagem ${record.id}: ${String(error)}`; onError(drawError.current); }
  }, [needsCanvas, geometry, image, record, camera, view, onError, budgetRevision, retry]);
  useEffect(() => {
    if (geometry?.error) { geometryError.current = geometry.error; onError(geometry.error); }
    else if (geometryError.current) { onError('', geometryError.current); geometryError.current = ''; }
    if (!needsCanvas && drawError.current) { onError('', drawError.current); drawError.current = ''; }
  }, [geometry?.error, needsCanvas, onError]);
  if (!image || !el.width || !el.height || geometry?.error) return null;
  if (extreme) return <g data-world-id={record.id} data-image-renderer="viewport" opacity={el.opacity / 100}>
    {geometry?.projection?.flat
      ? <polygon data-image-flat="true" points={geometry.projection.polygon.map(p => `${p.x},${p.y}`).join(' ')} fill={geometry.fill} />
      : needsCanvas && <foreignObject x="0" y="0" width={view.width} height={view.height}><canvas ref={canvas} width="0" height="0" style={{ display: 'block', width: view.width, height: view.height }} /></foreignObject>}
  </g>;
  const crop = imageCrop(el, image), radius = imageCornerRadius(el) * scale;
  return <g data-world-id={record.id} data-image-renderer="svg" opacity={el.opacity / 100} transform={`translate(${p.x} ${p.y}) rotate(${el.angle * 180 / Math.PI} ${width / 2} ${height / 2})`}>
    {radius > 0 && <defs><clipPath id={clipId}><rect width={width} height={height} rx={radius} ry={radius} /></clipPath></defs>}
    <g clipPath={radius > 0 ? `url(#${clipId})` : undefined}>
      <g transform={`translate(${el.scale[0] < 0 ? width : 0} ${el.scale[1] < 0 ? height : 0}) scale(${el.scale[0]} ${el.scale[1]})`}>
        <svg width={width} height={height} viewBox={`${crop.x} ${crop.y} ${crop.width} ${crop.height}`} preserveAspectRatio="none" overflow="hidden">
          <image href={image.url} width={image.width} height={image.height} preserveAspectRatio="none" />
        </svg>
      </g>
    </g>
  </g>;
}
