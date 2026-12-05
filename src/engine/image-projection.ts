import type { ExcalidrawImageElement } from '@excalidraw/excalidraw/element/types';
import { add, sub, shift, fromNumber, mul, ratio } from './dyadic';
import type { Camera, Point, Viewport } from './camera';
import type { WorldElement } from './document';
import { imagePolygon } from './rounded-image';
import type { ImageResource } from './image-resources';

export function imageCrop(el: ExcalidrawImageElement, image: { width: number; height: number }) {
  if (!el.crop) return { x: 0, y: 0, width: image.width, height: image.height };
  const x = image.width / el.crop.naturalWidth, y = image.height / el.crop.naturalHeight;
  return { x: el.crop.x * x, y: el.crop.y * y, width: el.crop.width * x, height: el.crop.height * y };
}
export function projectImage(record: WorldElement, camera: Camera, view: Viewport, image: { width: number; height: number }) {
  const el = record.element;
  if (el.type !== 'image') throw new Error('Expected image.');
  const crop = imageCrop(el, image), cos = Math.cos(el.angle), sin = Math.sin(el.angle);
  const width = fromNumber(el.width), height = fromNumber(el.height), cx = shift(width, -1), cy = shift(height, -1), cosD = fromNumber(cos), sinD = fromNumber(sin);
  const polygon = imagePolygon(record, camera, view);
  // Cancel the world origin before using doubles in SOURCE-pixel coordinates.
  // Extremely deep views collapse to a subpixel color, never to huge SVG transforms.
  const dx = sub(shift(sub(camera.x, record.x), -record.e), cx), dy = sub(shift(sub(camera.y, record.y), -record.e), cy);
  const u = ratio(add(cx, add(mul(dx, cosD), mul(dy, sinD))), width), v = ratio(add(cy, sub(mul(dy, cosD), mul(dx, sinD))), height);
  const center = { x: crop.x + crop.width * (el.scale[0] < 0 ? 1 - u : u), y: crop.y + crop.height * (el.scale[1] < 0 ? 1 - v : v) };
  const sx = ratio(shift(fromNumber(crop.width), camera.e - record.e), width) / camera.z * el.scale[0];
  const sy = ratio(shift(fromNumber(crop.height), camera.e - record.e), height) / camera.z * el.scale[1];
  const sourceAt = (p: Point) => ({ x: center.x + ((p.x - view.width / 2) * cos + (p.y - view.height / 2) * sin) * sx, y: center.y + (-(p.x - view.width / 2) * sin + (p.y - view.height / 2) * cos) * sy });
  const norm = cos * cos + sin * sin;
  const matrix = { a: cos / (sx * norm), b: sin / (sx * norm), c: -sin / (sy * norm), d: cos / (sy * norm), center };
  return { polygon, sourceAt, matrix, flat: Math.max(Math.abs(sx), Math.abs(sy)) * Math.max(view.width, view.height) < 1 / 1024 };
}
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
interface Pixels { data: Uint8ClampedArray; width: number; height: number; x: number; y: number; opaque: boolean }
const pixelCache = new WeakMap<ImageResource, Pixels>();
function readPixels(image: ImageResource, points: Point[]): Pixels {
  const cached = pixelCache.get(image); if (cached) return cached;
  const small = image.width * image.height <= 262144;
  const x = small ? 0 : clamp(Math.floor(Math.min(...points.map(p => p.x)) - 1), 0, image.width - 1);
  const y = small ? 0 : clamp(Math.floor(Math.min(...points.map(p => p.y)) - 1), 0, image.height - 1);
  const right = small ? image.width : clamp(Math.ceil(Math.max(...points.map(p => p.x)) + 1), x + 1, image.width);
  const bottom = small ? image.height : clamp(Math.ceil(Math.max(...points.map(p => p.y)) + 1), y + 1, image.height);
  const canvas = document.createElement('canvas'); canvas.width = right - x; canvas.height = bottom - y;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false; ctx.drawImage(image.image, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let opaque = true; for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { opaque = false; break; }
  const pixels = { data, width: canvas.width, height: canvas.height, x, y, opaque };
  if (small) pixelCache.set(image, pixels);
  canvas.width = canvas.height = 0; return pixels;
}
function sample(pixels: Pixels, x: number, y: number, output: Uint8ClampedArray, offset: number) {
  x = clamp(x - .5 - pixels.x, 0, pixels.width - 1); y = clamp(y - .5 - pixels.y, 0, pixels.height - 1);
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const a = (iy * pixels.width + ix) * 4, b = (iy * pixels.width + Math.min(ix + 1, pixels.width - 1)) * 4;
  const c = (Math.min(iy + 1, pixels.height - 1) * pixels.width + ix) * 4, d = (Math.min(iy + 1, pixels.height - 1) * pixels.width + Math.min(ix + 1, pixels.width - 1)) * 4;
  let wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
  const data = pixels.data;
  if (pixels.opaque) {
    for (let channel = 0; channel < 3; channel++) output[offset + channel] = data[a + channel] * wa + data[b + channel] * wb + data[c + channel] * wc + data[d + channel] * wd;
    output[offset + 3] = 255;
  } else {
    // Interpolate premultiplied colors, avoiding dark fringes around transparent pixels.
    wa *= data[a + 3] / 255; wb *= data[b + 3] / 255; wc *= data[c + 3] / 255; wd *= data[d + 3] / 255;
    const alpha = wa + wb + wc + wd;
    for (let channel = 0; channel < 3; channel++) output[offset + channel] = alpha ? (data[a + channel] * wa + data[b + channel] * wb + data[c + channel] * wc + data[d + channel] * wd) / alpha : 0;
    output[offset + 3] = alpha * 255;
  }
}
export function flatImageFill(image: ImageResource, projection: ReturnType<typeof projectImage>): string {
  const polygon = projection.polygon;
  if (polygon.length < 3) return 'transparent';
  const center = polygon.reduce((p, q) => ({ x: p.x + q.x / polygon.length, y: p.y + q.y / polygon.length }), { x: 0, y: 0 });
  const source = projection.sourceAt(center), rgba = new Uint8ClampedArray(4);
  sample(readPixels(image, [source]), source.x, source.y, rgba, 0);
  return `rgba(${rgba[0]},${rgba[1]},${rgba[2]},${rgba[3] / 255})`;
}
/** Bounded viewport rasterization. Native SDK geometry/assets are never rewritten. */
export function paintImage(canvas: HTMLCanvasElement, image: ImageResource, record: WorldElement, camera: Camera, view: Viewport, projection = projectImage(record, camera, view, image)) {
  const polygon = projection.polygon;
  canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
  const ctx = canvas.getContext('2d')!;
  if (polygon.length < 3) return;
  ctx.beginPath(); polygon.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.clip();
  if (projection.flat) {
    ctx.fillStyle = flatImageFill(image, projection); ctx.fillRect(0, 0, canvas.width, canvas.height); return;
  }
  const left = Math.max(0, Math.floor(Math.min(...polygon.map(p => p.x)))), top = Math.max(0, Math.floor(Math.min(...polygon.map(p => p.y))));
  const right = Math.min(canvas.width, Math.ceil(Math.max(...polygon.map(p => p.x)))), bottom = Math.min(canvas.height, Math.ceil(Math.max(...polygon.map(p => p.y))));
  if (right <= left || bottom <= top) return;
  const sourcePoints = polygon.map(projection.sourceAt), matrix = projection.matrix;
  // Let Canvas/Skia interpolate a small source patch when its transformed
  // coordinates are safely bounded. The output surface and clip stay viewport
  // sized; no giant SVG/raster target is allocated. Strong anisotropy falls back
  // to the software sampler below instead of risking nonfinite transforms.
  if (sourcePoints.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) {
    const x = clamp(Math.floor(Math.min(...sourcePoints.map(p => p.x))) - 1, 0, image.width - 1);
    const y = clamp(Math.floor(Math.min(...sourcePoints.map(p => p.y))) - 1, 0, image.height - 1);
    const w = clamp(Math.ceil(Math.max(...sourcePoints.map(p => p.x))) + 1, x + 1, image.width) - x;
    const h = clamp(Math.ceil(Math.max(...sourcePoints.map(p => p.y))) + 1, y + 1, image.height) - y;
    const tx = view.width / 2 + matrix.a * (x - matrix.center.x) + matrix.c * (y - matrix.center.y);
    const ty = view.height / 2 + matrix.b * (x - matrix.center.x) + matrix.d * (y - matrix.center.y);
    const mapped = [[0, 0], [w, 0], [w, h], [0, h]].flatMap(([x, y]) => [matrix.a * x + matrix.c * y + tx, matrix.b * x + matrix.d * y + ty]);
    if ([...mapped, matrix.a, matrix.b, matrix.c, matrix.d].every(n => Number.isFinite(n) && Math.abs(n) <= 2 ** 22)) {
      canvas.dataset.imageSampling = 'bounded-canvas';
      ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, tx, ty);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
      ctx.drawImage(image.image, x, y, w, h, 0, 0, w, h); return;
    }
  }
  canvas.dataset.imageSampling = 'software';
  const pixels = readPixels(image, sourcePoints);
  const scratch = document.createElement('canvas'); scratch.width = right - left; scratch.height = bottom - top;
  const out = scratch.getContext('2d')!, buffer = out.createImageData(scratch.width, scratch.height);
  const a = projection.sourceAt({ x: left + .5, y: top + .5 }), b = projection.sourceAt({ x: left + 1.5, y: top + .5 }), c = projection.sourceAt({ x: left + .5, y: top + 1.5 });
  for (let y = 0; y < scratch.height; y++) for (let x = 0; x < scratch.width; x++) sample(pixels, a.x + (b.x - a.x) * x + (c.x - a.x) * y, a.y + (b.y - a.y) * x + (c.y - a.y) * y, buffer.data, (y * scratch.width + x) * 4);
  out.putImageData(buffer, 0, 0); ctx.drawImage(scratch, left, top); scratch.width = scratch.height = 0;
}
