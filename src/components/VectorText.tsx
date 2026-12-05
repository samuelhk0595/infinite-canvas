import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Camera, Viewport } from '../engine/camera';
import type { WorldElement } from '../engine/document';
import { textOutlines, textOutlineKey, type TextOutline } from '../engine/text-outlines';
import { projectTextOutlines } from '../engine/text-projection';
import { useRetrySignal, type ErrorReporter } from './resource-retry';

/** Keep native text at ordinary sizes, but use clipped glyph contours before the
 * browser's scaled-font rasterizer starts clamping baselines and dropping ink. */
export function VectorText({ record, camera, view, children, onError }: { record: WorldElement; camera: Camera; view: Viewport; children: ReactNode; onError: ErrorReporter }) {
  const el = record.element;
  if (el.type !== 'text') throw new Error('VectorText requires a text element.');
  const key = textOutlineKey(el), retry = useRetrySignal(), lastError = useRef('');
  const [ready, setReady] = useState<{ key: string; outline: TextOutline } | null>(null);
  const scale = 2 ** (record.e - camera.e) * camera.z;
  const extreme = el.fontSize > 512 || el.fontSize < 1 || scale >= 2 ** 20 || el.fontSize * scale > 512 || Math.max(el.width, el.height) * scale > 32768;
  const prepare = extreme || el.fontSize * scale > 256 || Math.max(el.width, el.height) * scale > 16384;
  useEffect(() => {
    if (!prepare) return;
    let active = true;
    textOutlines(el).then(outline => { if (active) { setReady({ key, outline }); if (lastError.current) { onError('', lastError.current); lastError.current = ''; } } }).catch(error => { if (active) { lastError.current = `Não foi possível preparar os contornos do texto ${record.id}: ${String(error)}`; onError(lastError.current); } });
    return () => { active = false; };
  }, [key, prepare, onError, retry]);
  const result = useMemo(() => {
    if (!extreme || !ready || ready.key !== key) return null;
    try { return { paths: projectTextOutlines(ready.outline, record, camera, view), error: '' }; }
    catch (error) { return { paths: [], error: String(error) }; }
  }, [extreme, ready, key, record, camera, view]);
  const error = result?.error || (extreme && ready?.key === key && !ready.outline.complete ? 'Este texto contém glifos sem fonte vetorial local (por exemplo, emojis do sistema). Os glifos disponíveis continuam visíveis; os demais não são desenhados no modo vetorial. O texto original foi preservado.' : '');
  useEffect(() => { if (error) onError(error); }, [error, onError]);
  if (!result || result.error) return <>{children}</>;
  return <g data-world-id={record.id} data-vector-text="true" fill={el.strokeColor} opacity={el.opacity / 100} fillRule="nonzero">
    <title>{el.text}</title>
    {result.paths.map((d, i) => <path key={i} d={d} />)}
  </g>;
}
