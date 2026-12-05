import type { Font } from 'fontkit';
import type { ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types';
import type { Point } from './camera';

export interface OutlineSegment { points: Point[] }
export interface GlyphOutline { contours: OutlineSegment[][] }
export interface TextOutline { glyphs: GlyphOutline[]; complete: boolean }
interface FontFile { file: string; ranges: [number, number][] }
type FontManifest = Record<number, FontFile[]>;
const base = () => window.EXCALIDRAW_ASSET_PATH || '/excalidraw/';
let manifestPromise: Promise<FontManifest> | undefined;
const fonts = new Map<string, Promise<Font>>();
const layouts = new Map<string, Promise<TextOutline>>();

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
function rotate(p: Point, el: ExcalidrawTextElement): Point {
  const cx = el.width / 2, cy = el.height / 2;
  return { x: cx + (p.x - cx) * Math.cos(el.angle) - (p.y - cy) * Math.sin(el.angle), y: cy + (p.x - cx) * Math.sin(el.angle) + (p.y - cy) * Math.cos(el.angle) };
}
/** Layout is performed once in native units. Neither camera zoom nor screen font
 * limits participate. The same local WOFF2s are used by the SDK and the outlines. */
async function build(el: ExcalidrawTextElement): Promise<TextOutline> {
  const index = await manifest();
  if (!index[el.fontFamily]) return { glyphs: [], complete: false };
  const candidates = [...index[el.fontFamily], ...index[100], ...index[9]];
  const pick = (char: string) => candidates.find(file => file.ranges.some(([a, b]) => char.codePointAt(0)! >= a && char.codePointAt(0)! <= b));
  const glyphs: GlyphOutline[] = [];
  let complete = true;
  for (const [lineIndex, line] of el.text.replace(/\r\n?/g, '\n').split('\n').entries()) {
    const runs: { file: string; text: string }[] = [];
    for (const char of line) {
      const file = pick(char);
      if (!file) { complete = false; continue; }
      if (runs.at(-1)?.file === file.file) runs.at(-1)!.text += char;
      else runs.push({ file: file.file, text: char });
    }
    const shaped = await Promise.all(runs.map(async run => {
      const font = await loadFont(run.file);
      return { layout: font.layout(run.text), scale: el.fontSize / font.unitsPerEm };
    }));
    const width = shaped.reduce((sum, run) => sum + run.layout.advanceWidth * run.scale, 0);
    // SVG direction=rtl + anchor=end for left-aligned RTL still places its left edge at x=0.
    let cursor = el.textAlign === 'center' ? (el.width - width) / 2 : el.textAlign === 'right' ? el.width - width : 0;
    const baseline = textBaseline(el) + lineIndex * el.fontSize * el.lineHeight;
    for (const { layout, scale } of shaped) {
      for (let i = 0; i < layout.glyphs.length; i++) {
        const glyph = layout.glyphs[i], pos = layout.positions[i];
        const point = (x: number, y: number) => rotate({ x: cursor + (x + pos.xOffset) * scale, y: baseline - (y + pos.yOffset) * scale }, el);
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
        if (contours.length) glyphs.push({ contours });
        cursor += pos.xAdvance * scale;
      }
    }
  }
  return { glyphs, complete };
}
export function textOutlines(el: ExcalidrawTextElement): Promise<TextOutline> {
  const key = JSON.stringify([el.text, el.fontFamily, el.fontSize, el.lineHeight, el.textAlign, el.width, el.height, el.angle]);
  let promise = layouts.get(key);
  if (!promise) {
    promise = build(el); layouts.set(key, promise);
    if (layouts.size > 300) layouts.delete(layouts.keys().next().value!);
    promise.catch(() => layouts.delete(key));
  }
  return promise;
}
