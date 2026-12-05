import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { pack, unpack } from './dyadic';
import type { Camera } from './camera';
import { emptyDocument, type InfiniteDocument, type Element } from './document';

function cameraScale(c: any): { e: number; z: number } {
  if (!c || !Number.isSafeInteger(c.e) || !Number.isFinite(c.z) || c.z < 1 || c.z > 2) throw new Error('Câmera inválida.');
  // Recover the equivalent z=2 boundary emitted by older fractional zoom code.
  const e = c.e - (c.z === 2 ? 1 : 0), z = c.z === 2 ? 1 : c.z;
  if (!Number.isSafeInteger(e)) throw new Error('Câmera inválida.');
  return { e, z };
}
const packCamera = (c: Camera) => ({ ...cameraScale(c), x: pack(c.x), y: pack(c.y) });
function unpackCamera(c: any): Camera { return { ...cameraScale(c), x: unpack(c.x), y: unpack(c.y) }; }
export const MAX_RECORDS = 100_000, MAX_BOOKMARKS = 10_000, MAX_DOCUMENT_CHARS = 100_000_000;
export function serialize(doc: InfiniteDocument): string {
  if (doc.records.size > MAX_RECORDS || doc.bookmarks.length > MAX_BOOKMARKS) throw new Error('Limite de elementos ou vistas excedido; o salvamento anterior foi preservado.');
  const text = JSON.stringify({
    type: 'atlas-infinite', version: 1, name: doc.name,
    camera: packCamera(doc.camera),
    records: [...doc.records.values()].map(r => ({ ...r, x: pack(r.x), y: pack(r.y) })),
    files: doc.files,
    bookmarks: doc.bookmarks.map(b => ({ ...b, camera: packCamera(b.camera) })),
  });
  if (text.length > MAX_DOCUMENT_CHARS) throw new Error('Documento maior que 100 MB.');
  return text;
}
const allowedTypes = new Set(['rectangle', 'ellipse', 'diamond', 'line', 'arrow', 'freedraw', 'text', 'image', 'frame', 'magicframe', 'embeddable', 'iframe']);
function validateNumbers(value: unknown, depth = 0): void {
  if (depth > 30) throw new Error('Objeto excessivamente aninhado.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Geometria inválida.');
  if (value && typeof value === 'object') for (const v of Object.values(value)) validateNumbers(v, depth + 1);
}
const validId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512 && !['__proto__', 'constructor', 'prototype'].includes(v);
const nullableId = (v: unknown) => v == null || validId(v);
const point = (v: any) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const nullablePoint = (v: any) => v == null || point(v);
function binding(v: any): boolean { return v == null || (typeof v === 'object' && validId(v.elementId) && Number.isFinite(v.focus) && Number.isFinite(v.gap) && v.gap >= 0 && nullablePoint(v.fixedPoint)); }
export function validateElement(el: any): asserts el is Element {
  if (!el || !validId(el.id) || !allowedTypes.has(el.type) || !Array.isArray(el.groupIds) || !el.groupIds.every(validId) || !nullableId(el.frameId) || ![el.x, el.y, el.width, el.height, el.angle, el.strokeWidth, el.opacity, el.roughness, el.version, el.versionNonce, el.seed, el.updated].every(Number.isFinite) || typeof el.isDeleted !== 'boolean' || typeof el.locked !== 'boolean') throw new Error('Elemento inválido.');
  if (Math.max(Math.abs(el.width), Math.abs(el.height)) > 1e12 || el.width < 0 || el.height < 0 || el.strokeWidth < 0 || el.opacity < 0 || el.opacity > 100) throw new Error('Geometria fora da faixa local suportada.');
  if (![el.strokeColor, el.backgroundColor, el.fillStyle, el.strokeStyle].every(v => typeof v === 'string') || !(el.boundElements == null || (Array.isArray(el.boundElements) && el.boundElements.every((b: any) => b && validId(b.id) && ['text', 'arrow'].includes(b.type)))) || !(el.roundness == null || (typeof el.roundness === 'object' && [1, 2, 3].includes(el.roundness.type) && (el.roundness.value == null || Number.isFinite(el.roundness.value))))) throw new Error('Estilo ou vínculos inválidos.');
  if (el.type === 'text' && (typeof el.text !== 'string' || typeof el.originalText !== 'string' || !Number.isFinite(el.fontSize) || el.fontSize <= 0 || !Number.isInteger(el.fontFamily) || !Number.isFinite(el.lineHeight) || el.lineHeight <= 0 || !['left', 'center', 'right'].includes(el.textAlign) || !['top', 'middle', 'bottom'].includes(el.verticalAlign) || !nullableId(el.containerId) || typeof el.autoResize !== 'boolean')) throw new Error('Texto inválido.');
  if (['line', 'arrow', 'freedraw'].includes(el.type) && (!Array.isArray(el.points) || el.points.length > 1_000_000 || !el.points.every(point) || !nullablePoint(el.lastCommittedPoint))) throw new Error('Pontos inválidos.');
  if (['line', 'arrow'].includes(el.type) && (!binding(el.startBinding) || !binding(el.endBinding))) throw new Error('Conexão inválida.');
  if (el.type === 'arrow' && el.elbowed && !(el.fixedSegments == null || (Array.isArray(el.fixedSegments) && el.fixedSegments.every((s: any) => s && Number.isInteger(s.index) && point(s.start) && point(s.end))))) throw new Error('Segmentos inválidos.');
  if (el.type === 'freedraw' && (!Array.isArray(el.pressures) || !el.pressures.every(Number.isFinite) || typeof el.simulatePressure !== 'boolean')) throw new Error('Traço inválido.');
  if (el.type === 'image') {
    if (!nullableId(el.fileId) || !point(el.scale) || !el.scale.every((s: number) => s === 1 || s === -1) || !['pending', 'saved', 'error'].includes(el.status)) throw new Error('Imagem inválida.');
    if (el.crop != null && (!['x', 'y', 'width', 'height', 'naturalWidth', 'naturalHeight'].every(k => Number.isFinite(el.crop[k])) || el.crop.width <= 0 || el.crop.height <= 0 || el.crop.naturalWidth <= 0 || el.crop.naturalHeight <= 0)) throw new Error('Recorte inválido.');
  }
  if (['frame', 'magicframe'].includes(el.type) && el.name != null && typeof el.name !== 'string') throw new Error('Frame inválido.');
  if (el.customData != null && (typeof el.customData !== 'object' || Array.isArray(el.customData))) throw new Error('Metadados inválidos.');
  if (el.link && (typeof el.link !== 'string' || !/^(https?:|mailto:|#)/i.test(el.link))) el.link = null;
  validateNumbers(el);
}
function validateFile(id: string, file: any): void {
  if (!validId(id) || !file || id !== file.id || typeof file.dataURL !== 'string' || !/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml|avif);/i.test(file.dataURL) || typeof file.mimeType !== 'string' || !Number.isFinite(file.created)) throw new Error('Imagem inválida.');
}
export function deserialize(text: string): InfiniteDocument {
  if (text.length > MAX_DOCUMENT_CHARS) throw new Error('Arquivo maior que 100 MB.');
  const data = JSON.parse(text);
  if (!data || data.type !== 'atlas-infinite' || data.version !== 1 || !Array.isArray(data.records) || data.records.length > MAX_RECORDS) throw new Error('Formato Atlas não reconhecido.');
  const doc = emptyDocument();
  doc.name = typeof data.name === 'string' ? data.name.slice(0, 100) : 'Meu atlas';
  doc.camera = unpackCamera(data.camera);
  for (const record of data.records) {
    if (!record || typeof record !== 'object') throw new Error('Registro inválido.');
    validateElement(record.element);
    if (record.id !== record.element.id || doc.records.has(record.id) || !Number.isSafeInteger(record.e) || !Number.isSafeInteger(record.revision) || record.revision < 0) throw new Error('Identidade ou escala inválida.');
    doc.records.set(record.id, { ...record, x: unpack(record.x), y: unpack(record.y) });
  }
  if (!Array.isArray(data.bookmarks) || data.bookmarks.length > MAX_BOOKMARKS) throw new Error('Lista de vistas inválida.');
  doc.bookmarks = data.bookmarks.map((b: any) => {
    if (typeof b.id !== 'string' || typeof b.name !== 'string') throw new Error('Vista inválida.');
    return { id: b.id, name: b.name.slice(0, 100), camera: unpackCamera(b.camera) };
  });
  const files: BinaryFiles = Object.create(null);
  if (!data.files || typeof data.files !== 'object' || Array.isArray(data.files)) throw new Error('Imagens inválidas.');
  for (const [id, file] of Object.entries(data.files) as [string, any][]) {
    validateFile(id, file);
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
    const tx = db.transaction('documents', 'readonly'), store = tx.objectStore('documents');
    const req = store.get('current');
    req.onsuccess = () => {
      const saved = req.result;
      if (saved == null || typeof saved === 'string') { resolve(saved ?? null); return; } // legacy saves
      if (saved.format !== 'atlas-local-assets-v1' || typeof saved.document !== 'string' || !Array.isArray(saved.assetIds) || !saved.assetIds.every(validId)) { reject(new Error('Salvamento local inválido.')); return; }
      const files: BinaryFiles = Object.create(null);
      const finish = () => {
        try { const data = JSON.parse(saved.document); data.files = files; resolve(JSON.stringify(data)); }
        catch (error) { reject(error); }
      };
      if (!saved.assetIds.length) { finish(); return; }
      let remaining = saved.assetIds.length;
      for (const id of saved.assetIds) {
        const asset = store.get(`asset:${id}`);
        asset.onsuccess = () => {
          try { validateFile(id, asset.result); files[id] = asset.result; if (!--remaining) finish(); }
          catch (error) { reject(error); }
        };
        asset.onerror = () => reject(asset.error);
      }
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
const assetSizes = new WeakMap<object, number>();
const savedAssets = new Map<string, BinaryFiles[string]>();
let lastSaveToken = '';
function storageSize(text: string, files: BinaryFiles): number {
  let size = text.length, count = 0;
  for (const [id, file] of Object.entries(files)) {
    let bytes = assetSizes.get(file);
    if (bytes == null) { validateFile(id, file); bytes = JSON.stringify(file).length; assetSizes.set(file, bytes); }
    size += JSON.stringify(id).length + 1 + bytes; count++;
  }
  return size + Math.max(0, count - 1);
}
export async function saveLocal(text: string, files?: BinaryFiles): Promise<void> {
  if ((files ? storageSize(text, files) : text.length) > MAX_DOCUMENT_CHARS) throw new Error('Documento maior que 100 MB; salvamento anterior preservado.');
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', 'readwrite'), store = tx.objectStore('documents');
    const ids = Object.keys(files ?? {}), idsSet = new Set(ids);
    const token = crypto.randomUUID(), previous = store.get('asset-owner');
    previous.onsuccess = () => {
      for (const id of previous.result?.assetIds ?? []) if (!idsSet.has(id)) store.delete(`asset:${id}`);
      // An atomic ownership token invalidates the identity cache after another
      // tab writes, without reading/cloning every image on camera-only saves.
      const ownsAssets = previous.result?.token === lastSaveToken;
      for (const id of ids) if (!ownsAssets || savedAssets.get(id) !== files![id]) store.put(files![id], `asset:${id}`);
      store.put({ token, assetIds: ids }, 'asset-owner');
      store.put(files ? { format: 'atlas-local-assets-v1', document: text, assetIds: ids } : text, 'current');
    };
    tx.oncomplete = () => {
      lastSaveToken = token;
      savedAssets.clear(); if (files) for (const id of ids) savedAssets.set(id, files[id]);
      db.close(); resolve();
    };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Salvamento interrompido.')); };
  });
}
/** Raw, non-destructive recovery when normal validation/opening fails. */
export async function exportLocalRecovery(): Promise<void> {
  const db = await openDB();
  const entries = await new Promise<unknown[]>((resolve, reject) => {
    const tx = db.transaction('documents', 'readonly'), store = tx.objectStore('documents');
    const keys = store.getAllKeys(), values = store.getAll();
    tx.oncomplete = () => { db.close(); resolve(keys.result.map((key, i) => [key, values.result[i]])); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
  download(new Blob([JSON.stringify({ type: 'atlas-local-recovery', version: 1, entries })], { type: 'application/json' }), 'atlas-recuperacao.json');
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
