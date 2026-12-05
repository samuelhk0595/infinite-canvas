import type { Font } from 'fontkit';
import type { ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types';
import type { Point } from './camera';
import { AsyncCache } from './async-cache';

export interface OutlineSegment { points: Point[] }
export interface GlyphOutline { contours: OutlineSegment[][] }
export interface TextOutline { glyphs: GlyphOutline[]; complete: boolean }
interface FontFile { file: string; ranges: [number, number][] }
type FontManifest = Record<number, FontFile[]>;
const base = () => window.EXCALIDRAW_ASSET_PATH || '/excalidraw/';
let manifestPromise: Promise<FontManifest> | undefined;
const fonts = new Map<string, Promise<Font>>();
const layouts = new AsyncCache<string, TextOutline>({ entries: 300, weight: 250_000, concurrency: 2, weigh: outline => outline.glyphs.reduce((sum, glyph) => sum + glyph.contours.reduce((n, contour) => n + contour.reduce((m, segment) => m + segment.points.length, 0), 0), 0) });
const layoutKeys = new WeakMap<ExcalidrawTextElement, string>();
export function textOutlineKey(el: ExcalidrawTextElement): string {
  let key = layoutKeys.get(el);
  if (!key) { key = JSON.stringify([el.text, el.fontFamily, el.fontSize, el.lineHeight, el.textAlign, el.width, el.height, el.angle]); layoutKeys.set(el, key); }
  return key;
}

const metrics: Record<number, [number, number, number]> = {
  1: [1000, 886, -374], 2: [2048, 1577, -471], 3: [2048, 1900, -480],
  5: [1000, 886, -374], 6: [1000, 1011, -353], 7: [1000, 923, -220],
  8: [1000, 750, -250], 9: [2048, 1854, -434],
};
export function textBaseline(el: { fontFamily: number; fontSize: number; lineHeight: number }): number {
  // Excalidraw 0.18.1's getVerticalOffset, NOT the OpenType ascender alone.
  const [em, ascent, descent] = metrics[el.fontFamily] ?? metrics[1];
  const sizeEm = el.fontSize / em;
  const lineGap = (el.fontSize * el.lineHeight - sizeEm * ascent + sizeEm * descent) / 2;
  return sizeEm * ascent + lineGap;
}
async function manifest(): Promise<FontManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(`${base()}font-manifest.json`).then(async response => {
      if (!response.ok) throw new Error('Não foi possível carregar o índice das fontes.');
      return response.json();
    }).catch(error => { manifestPromise = undefined; throw error; });
  }
  return manifestPromise;
}
async function loadFont(file: string): Promise<Font> {
  let promise = fonts.get(file);
  if (!promise) {
    promise = Promise.all([import('fontkit'), fetch(`${base()}${file}`).then(async response => {
      if (!response.ok) throw new Error(`Não foi possível carregar a fonte ${file}.`);
      return new Uint8Array(await response.arrayBuffer());
    })]).then(([{ create }, bytes]) => create(bytes));
    fonts.set(file, promise);
    promise.catch(() => fonts.delete(file));
  }
  return promise;
}
const familyNames: Record<number, string> = { 1: 'Virgil', 2: 'Helvetica', 3: 'Cascadia', 5: 'Excalifont', 6: 'Nunito', 7: 'Lilita One', 8: 'Comic Shanns', 9: 'Liberation Sans' };
/** Layout is performed once in native units. Neither camera zoom nor screen font
 * limits participate. The same local WOFF2s are used by the SDK and the outlines. */
async function build(el: ExcalidrawTextElement): Promise<TextOutline> {
  if (el.text.length > 50_000) throw new Error('Texto acima de 50.000 caracteres; divida-o em blocos para preparar os contornos. O original foi preservado.');
  const index = await manifest();
  if (!index[el.fontFamily]) return { glyphs: [], complete: false };
  const candidates = [...index[el.fontFamily], ...index[100], ...index[9]];
  const pick = (char: string) => candidates.find(file => file.ranges.some(([a, b]) => char.codePointAt(0)! >= a && char.codePointAt(0)! <= b));
  const glyphs: GlyphOutline[] = [];
  let complete = true, controls = 0;
  const cx = el.width / 2, cy = el.height / 2, cos = Math.cos(el.angle), sin = Math.sin(el.angle);
  const rotate = (p: Point): Point => ({ x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos });
  let measure: CanvasRenderingContext2D | null = null;
  const measureSize = Math.min(128, Math.max(1, el.fontSize));
  const missingAdvance = (text: string) => {
    if (!measure) { measure = document.createElement('canvas').getContext('2d')!; measure.font = `${measureSize}px "${familyNames[el.fontFamily] ?? 'sans-serif'}"`; }
    return measure.measureText(text).width * el.fontSize / measureSize;
  };
  for (const [lineIndex, line] of el.text.replace(/\r\n?/g, '\n').split('\n').entries()) {
    const runs: { file: string | null; text: string }[] = [];
    for (const char of line) {
      const file = pick(char)?.file ?? null;
      if (!file) complete = false;
      if (runs.length && runs.at(-1)!.file === file) runs.at(-1)!.text += char;
      else runs.push({ file, text: char });
    }
    const shaped = await Promise.all(runs.map(async run => {
      if (!run.file) return { layout: null, scale: 1, advance: missingAdvance(run.text) };
      const font = await loadFont(run.file), layout = font.layout(run.text), scale = el.fontSize / font.unitsPerEm;
      return { layout, scale, advance: layout.advanceWidth * scale };
    }));
    const width = shaped.reduce((sum, run) => sum + run.advance, 0);
    // SVG direction=rtl + anchor=end for left-aligned RTL still places its left edge at x=0.
    let cursor = el.textAlign === 'center' ? (el.width - width) / 2 : el.textAlign === 'right' ? el.width - width : 0;
    const baseline = textBaseline(el) + lineIndex * el.fontSize * el.lineHeight;
    for (const { layout, scale, advance } of shaped) {
      if (!layout) { cursor += advance; continue; }
      for (let i = 0; i < layout.glyphs.length; i++) {
        const glyph = layout.glyphs[i], pos = layout.positions[i];
        const point = (x: number, y: number) => rotate({ x: cursor + (x + pos.xOffset) * scale, y: baseline - (y + pos.yOffset) * scale });
        const contours: OutlineSegment[][] = [];
        let contour: OutlineSegment[] = [], current: Point | null = null, start: Point | null = null;
        for (const { command, args } of glyph.path.commands) {
          if (command === 'moveTo') {
            if (contour.length) contours.push(contour);
            contour = []; current = point(args[0], args[1]); start = current;
          } else if (command === 'closePath') {
            if (current && start) contour.push({ points: [current, start] });
            if (contour.length) contours.push(contour);
            contour = []; current = start = null;
          } else if (current) {
            const points: Point[] = [current];
            for (let j = 0; j < args.length; j += 2) points.push(point(args[j], args[j + 1]));
            contour.push({ points }); current = points.at(-1)!;
          }
        }
        if (contour.length) contours.push(contour);
        controls += contours.reduce((sum, contour) => sum + contour.reduce((n, segment) => n + segment.points.length, 0), 0);
        if (controls > 250_000) throw new Error('Contornos acima do orçamento por texto; divida-o em blocos. O original foi preservado.');
        if (contours.length) glyphs.push({ contours });
        cursor += pos.xAdvance * scale;
      }
    }
  }
  return { glyphs, complete };
}
export function textOutlines(el: ExcalidrawTextElement): Promise<TextOutline> {
  return layouts.get(textOutlineKey(el), () => build(el));
}
