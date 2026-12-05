import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Camera, Viewport } from '../engine/camera';
import type { WorldElement } from '../engine/document';
import { textOutlines, type TextOutline } from '../engine/text-outlines';
import { projectTextOutlines } from '../engine/text-projection';

/** Keep native text at ordinary sizes, but use clipped glyph contours before the
 * browser's scaled-font rasterizer starts clamping baselines and dropping ink. */
export function VectorText({ record, camera, view, children, onError }: { record: WorldElement; camera: Camera; view: Viewport; children: ReactNode; onError: (message: string) => void }) {
  const el = record.element;
  if (el.type !== 'text') throw new Error('VectorText requires a text element.');
  const key = JSON.stringify([el.text, el.fontFamily, el.fontSize, el.lineHeight, el.textAlign, el.width, el.height, el.angle]);
  const [ready, setReady] = useState<{ key: string; outline: TextOutline } | null>(null);
  const scale = 2 ** (record.e - camera.e) * camera.z;
  const extreme = el.fontSize > 512 || el.fontSize < 1 || scale >= 2 ** 20 || el.fontSize * scale > 512 || Math.max(el.width, el.height) * scale > 32768;
  useEffect(() => {
    let active = true;
    textOutlines(el).then(outline => { if (active) setReady({ key, outline }); }).catch(error => { if (active) onError(`Não foi possível preparar os contornos do texto: ${String(error)}`); });
    return () => { active = false; };
  }, [key, onError]);
  const result = useMemo(() => {
    if (!extreme || !ready || ready.key !== key || !ready.outline.complete) return null;
    try { return { paths: projectTextOutlines(ready.outline, record, camera, view), error: '' }; }
    catch (error) { return { paths: [], error: String(error) }; }
  }, [extreme, ready, key, record, camera, view]);
  const error = result?.error || (extreme && ready?.key === key && !ready.outline.complete ? 'Este texto contém glifos sem fonte vetorial local (por exemplo, emojis do sistema). O zoom extremo desses glifos ainda depende do navegador; o texto foi preservado.' : '');
  useEffect(() => { if (error) onError(error); }, [error, onError]);
  if (!result || result.error) return <>{children}</>;
  return <g data-world-id={record.id} data-vector-text="true" fill={el.strokeColor} opacity={el.opacity / 100} fillRule="nonzero">
    <title>{el.text}</title>
    {result.paths.map((d, i) => <path key={i} d={d} />)}
  </g>;
}
