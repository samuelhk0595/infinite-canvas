import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { pack, unpack } from './dyadic';
import type { Camera } from './camera';
import { emptyDocument, type InfiniteDocument, type Element } from './document';

const packCamera = (c: Camera) => ({ ...c, x: pack(c.x), y: pack(c.y) });
function unpackCamera(c: any): Camera {
  if (!c || !Number.isSafeInteger(c.e) || !Number.isFinite(c.z) || c.z < 1 || c.z >= 2) throw new Error('Câmera inválida.');
  return { x: unpack(c.x), y: unpack(c.y), e: c.e, z: c.z };
}
export function serialize(doc: InfiniteDocument): string {
  return JSON.stringify({
    type: 'atlas-infinite', version: 1, name: doc.name,
    camera: packCamera(doc.camera),
    records: [...doc.records.values()].map(r => ({ ...r, x: pack(r.x), y: pack(r.y) })),
    files: doc.files,
    bookmarks: doc.bookmarks.map(b => ({ ...b, camera: packCamera(b.camera) })),
  });
}
const allowedTypes = new Set(['rectangle', 'ellipse', 'diamond', 'line', 'arrow', 'freedraw', 'text', 'image', 'frame', 'magicframe', 'embeddable', 'iframe']);
function validateNumbers(value: unknown, depth = 0): void {
  if (depth > 30) throw new Error('Objeto excessivamente aninhado.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Geometria inválida.');
  if (value && typeof value === 'object') for (const v of Object.values(value)) validateNumbers(v, depth + 1);
}
export function validateElement(el: any): asserts el is Element {
  if (!el || typeof el.id !== 'string' || !allowedTypes.has(el.type) || !Array.isArray(el.groupIds) || ![el.x, el.y, el.width, el.height, el.angle, el.strokeWidth].every(Number.isFinite)) throw new Error('Elemento inválido.');
  if (Math.max(Math.abs(el.width), Math.abs(el.height)) > 1e12 || el.width < 0 || el.height < 0 || el.strokeWidth < 0) throw new Error('Geometria fora da faixa local suportada.');
  if (el.link && !/^(https?:|mailto:|#)/i.test(el.link)) el.link = null;
  validateNumbers(el);
}
export function deserialize(text: string): InfiniteDocument {
  if (text.length > 100_000_000) throw new Error('Arquivo maior que 100 MB.');
  const data = JSON.parse(text);
  if (data.type !== 'atlas-infinite' || data.version !== 1 || !Array.isArray(data.records) || data.records.length > 100_000) throw new Error('Formato Atlas não reconhecido.');
  const doc = emptyDocument();
  doc.name = typeof data.name === 'string' ? data.name.slice(0, 100) : 'Meu atlas';
  doc.camera = unpackCamera(data.camera);
  for (const record of data.records) {
    validateElement(record.element);
    if (record.id !== record.element.id || doc.records.has(record.id) || !Number.isSafeInteger(record.e) || !Number.isSafeInteger(record.revision) || record.revision < 0) throw new Error('Identidade ou escala inválida.');
    doc.records.set(record.id, { ...record, x: unpack(record.x), y: unpack(record.y) });
  }
  if (!Array.isArray(data.bookmarks) || data.bookmarks.length > 10_000) throw new Error('Lista de vistas inválida.');
  doc.bookmarks = data.bookmarks.map((b: any) => {
    if (typeof b.id !== 'string' || typeof b.name !== 'string') throw new Error('Vista inválida.');
    return { id: b.id, name: b.name.slice(0, 100), camera: unpackCamera(b.camera) };
  });
  const files: BinaryFiles = {};
  if (!data.files || typeof data.files !== 'object' || Array.isArray(data.files)) throw new Error('Imagens inválidas.');
  for (const [id, file] of Object.entries(data.files) as [string, any][]) {
    if (id !== file.id || typeof file.dataURL !== 'string' || !/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml|avif);/i.test(file.dataURL)) throw new Error('Imagem inválida.');
    files[id] = file;
  }
  doc.files = files;
  return doc;
}
const DB_NAME = 'atlas-infinite-v1';
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function loadLocal(): Promise<string | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', 'readonly');
    const req = tx.objectStore('documents').get('current');
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}
export async function saveLocal(text: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', 'readwrite');
    tx.objectStore('documents').put(text, 'current');
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Salvamento interrompido.')); };
  });
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
