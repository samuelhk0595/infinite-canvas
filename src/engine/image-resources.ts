import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { AsyncCache } from './async-cache';

type File = BinaryFiles[string];
export interface ImageResource { image: HTMLImageElement; url: string; width: number; height: number; bytes: number }
interface Entry { refs: number; promise: Promise<ImageResource>; resource?: ImageResource; settled?: boolean }
const entries = new Map<File, Entry>();
const decoder = new AsyncCache<Entry, ImageResource>({ entries: 0, weight: 1, concurrency: 2, weigh: () => 1 });
const MAX_PIXELS = 16_777_216, MAX_ACTIVE_BYTES = 256 * 2 ** 20, MAX_IDLE_BYTES = 32 * 2 ** 20;
export class ImageBudgetError extends Error {}
const availabilityListeners = new Set<() => void>();
let notificationPending = false;
function available() {
  if (notificationPending) return;
  notificationPending = true;
  queueMicrotask(() => { notificationPending = false; for (const listener of availabilityListeners) listener(); });
}
export function subscribeImageAvailability(listener: () => void) { availabilityListeners.add(listener); return () => { availabilityListeners.delete(listener); }; }

/** Best-effort pre-decode guard for common raster headers. The decoded size is
 * checked again for every format. This is not a hostile-image sandbox. */
export function imageHeaderSize(bytes: Uint8Array): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number, text: string) => [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  if (bytes.length >= 24 && bytes[0] === 137 && tag(1, 'PNG')) return [view.getUint32(16), view.getUint32(20)];
  if (bytes.length >= 10 && tag(0, 'GIF8')) return [view.getUint16(6, true), view.getUint16(8, true)];
  if (bytes.length >= 30 && tag(0, 'RIFF') && tag(8, 'WEBP')) {
    if (tag(12, 'VP8X')) return [1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16)];
    if (tag(12, 'VP8 ')) return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    if (tag(12, 'VP8L')) { const bits = view.getUint32(21, true); return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]; }
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    for (let offset = 2; offset + 4 <= bytes.length;) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      if (offset + 2 > bytes.length) break;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && size >= 7) return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
      offset += size;
    }
  }
  return null;
}
function checkSize(width: number, height: number) {
  if (!width || !height || width * height > MAX_PIXELS || Math.max(width, height) > 32768) throw new Error('Imagem acima do orçamento de 16 megapixels/32768 pixels por lado. Reduza a resolução; o arquivo original foi preservado.');
}
function dispose(file: File, entry: Entry) {
  if (entry.resource) { URL.revokeObjectURL(entry.resource.url); entry.resource.image.src = ''; }
  entries.delete(file);
}
function prune(allIdle = false) {
  let count = 0, bytes = 0;
  for (const entry of entries.values()) if (!entry.refs && entry.resource) { count++; bytes += entry.resource.bytes; }
  for (const [file, entry] of entries) {
    if (!entry.refs && entry.resource && (allIdle || count > 64 || bytes > MAX_IDLE_BYTES)) { count--; bytes -= entry.resource.bytes; dispose(file, entry); }
  }
}
export function imageResourceStats() {
  let activeBytes = 0, idleBytes = 0, idle = 0, pending = 0;
  for (const entry of entries.values()) {
    if (!entry.resource) pending++;
    else if (entry.refs) activeBytes += entry.resource.bytes;
    else { idle++; idleBytes += entry.resource.bytes; }
  }
  return { entries: entries.size, idle, pending, activeBytes, idleBytes };
}
export function acquireImage(file: File): { promise: Promise<ImageResource>; release: () => void } {
  let entry = entries.get(file);
  if (!entry) {
    entry = { refs: 0, promise: null! }; entries.set(file, entry);
    const current = entry;
    entry.promise = decoder.get(current, async () => {
      if (!current.refs) throw new Error('Preparação de imagem cancelada fora da vista.');
      const response = await fetch(file.dataURL), blob = await response.blob();
      const header = imageHeaderSize(new Uint8Array(await blob.slice(0, 1_048_576).arrayBuffer()));
      if (header) checkSize(...header);
      if (!current.refs) throw new Error('Preparação de imagem cancelada fora da vista.');
      const url = URL.createObjectURL(blob), image = new Image(); image.decoding = 'async'; image.src = url;
      try {
        await image.decode();
        if (!current.refs) throw new Error('Preparação de imagem cancelada fora da vista.');
        checkSize(image.naturalWidth, image.naturalHeight);
        const bytes = image.naturalWidth * image.naturalHeight * 4 + blob.size;
        const total = () => [...entries.values()].reduce((sum, item) => sum + (item.resource?.bytes ?? 0), bytes);
        if (total() > MAX_ACTIVE_BYTES) prune(true);
        if (total() > MAX_ACTIVE_BYTES) throw new ImageBudgetError('Imagens visíveis acima do orçamento de 256 MiB. Reduza a quantidade/resolução; os originais foram preservados.');
        const resource = { image, url, width: image.naturalWidth, height: image.naturalHeight, bytes };
        current.resource = resource; return resource;
      } catch (error) { URL.revokeObjectURL(url); image.src = ''; throw error; }
    }).then(resource => { current.settled = true; prune(); return resource; }).catch(error => { if (entries.get(file) === current) entries.delete(file); throw error; });
  }
  entry.refs++; entries.delete(file); entries.set(file, entry);
  let released = false;
  return { promise: entry.promise, release: () => { if (released) return; released = true; entry.refs--; prune(); if (!entry.refs && entry.resource) available(); } };
}
