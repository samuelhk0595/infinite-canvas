import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@excalidraw/excalidraw', () => ({ CaptureUpdateAction: { NEVER: 'NEVER' }, convertToExcalidrawElements: vi.fn(), restoreElements: vi.fn() }));
import { InfiniteEditor } from './editor';
import * as documentEngine from './document';
import { captureElement, emptyDocument, type Element } from './document';
import { homeCamera } from './camera';
import { add, fromNumber, shift } from './dyadic';

const rectangle = (id = 'a'): Element => ({ id, type: 'rectangle', x: 1, y: 2, width: 20, height: 20, angle: 0, strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: null } as Element);
function rig(editor = new InfiniteEditor(emptyDocument(), async () => {})) {
  const generation = editor.nativeGeneration;
  let scene: Element[] = [], files: any = {}, state: any = { zoom: { value: 1 }, scrollX: 600, scrollY: 400, selectedElementIds: {}, selectedGroupIds: {} };
  const api: any = {
    history: { clear: vi.fn() }, registerAction: vi.fn(), getAppState: () => state, getSceneElements: () => scene, getFiles: () => files,
    addFiles: (added: any[]) => { for (const file of added) if (!files[file.id]) { if (file.mimeType === 'image/svg+xml') { file.dataURL += '#sdk-normalized'; file.version = 2; } files[file.id] = file; } },
    resetScene: () => { scene = []; },
    updateScene: (update: any) => { if (update.elements) scene = update.elements; if (update.appState) state = { ...state, ...update.appState }; editor.onChange(scene, state, files, generation); },
  };
  editor.connect(api);
  return { editor, api, callback: (elements: Element[], assets = files) => editor.onChange(elements, state, assets, generation) };
}
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 1; }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('adapter generations and immutable baselines', () => {
  it('does not resurrect creation after undo or replacement, including untagged callbacks', () => {
    const { editor, api, callback } = rig();
    const fresh = rectangle(); callback([fresh]); editor.commit();
    editor.project(); const tagged = structuredClone(api.getSceneElements());
    editor.undo(); expect(editor.doc.records.size).toBe(0); expect(editor.history.canRedo).toBe(true);
    callback(tagged); callback([fresh]); callback([]);
    expect(editor.doc.records.size).toBe(0); expect(editor.history.canRedo).toBe(true);
    editor.redo(); editor.replace(emptyDocument()); const current = rig(editor); callback(tagged);
    expect(editor.doc.records.size).toBe(0);
    current.callback([{ ...tagged[0], id: 'legitimate-copy' }]);
    expect(editor.doc.records.has('legitimate-copy')).toBe(true);
  });
  it('rejects pre-rebase untagged callbacks for both resident and virtualized drawings', () => {
    for (const depth of [1, 20]) {
      const { editor, callback } = rig(), fresh = rectangle('new'); callback([fresh]); editor.commit();
      const before = editor.doc.records.get('new'); editor.zoom(depth); callback([fresh]);
      expect(editor.doc.records.get('new')).toBe(before);
    }
  });
  it('rejects old untagged callbacks even when replacement reuses the same element IDs', () => {
    const { editor, callback } = rig(); callback([rectangle('same')]); editor.commit();
    const doc = emptyDocument(); doc.records.set('same', captureElement({ ...rectangle('same'), width: 999 }, homeCamera()));
    editor.replace(doc); rig(editor); callback([rectangle('same')]);
    expect(editor.doc.records.get('same')!.element.width).toBe(999); expect(editor.history.canUndo).toBe(false);
  });
  it('keeps outbound SDK SVG normalization local to cloned asset objects', () => {
    const doc = emptyDocument(), file = { id: 'svg', dataURL: 'data:image/svg+xml;base64,AAAA', mimeType: 'image/svg+xml', created: 1 } as any;
    doc.files.svg = file;
    const { editor, api, callback } = rig(new InfiniteEditor(doc, async () => {}));
    expect(api.getFiles().svg.dataURL).toContain('#sdk-normalized');
    callback([]); expect(editor.doc.files.svg).toBe(file);
    expect(file.dataURL).toBe('data:image/svg+xml;base64,AAAA'); expect(file.version).toBeUndefined();
  });
  it('prepares just one projection per zoom and keeps SDK mutation isolated', () => {
    const { editor, api } = rig(); editor.addElements([rectangle()]);
    const project = vi.spyOn(documentEngine, 'sceneProjection');
    editor.zoom(.25); expect(project).toHaveBeenCalledTimes(1);
    const incoming = api.getSceneElements()[0]; incoming.groupIds.push('sdk-mutated');
    expect(editor.baseline.get('a')!.groupIds).toEqual([]);
    expect(editor.doc.records.get('a')!.element.groupIds).toEqual([]);
  });
  it('keeps exact residual positions through property changes and applies movement as a delta', () => {
    const doc = emptyDocument(), record = captureElement(rectangle(), homeCamera());
    record.x = add(fromNumber(1), shift(fromNumber(1), -200)); doc.records.set(record.id, record);
    const { editor, api, callback } = rig(new InfiniteEditor(doc, async () => {}));
    const originalX = editor.doc.records.get('a')!.x;
    callback(api.getSceneElements().map((el: Element) => ({ ...el, strokeColor: '#ff0000' })));
    expect(editor.doc.records.get('a')!.x).toEqual(originalX);
    callback([...editor.baseline.values()].map(el => ({ ...el, x: el.x + 2 })));
    expect(editor.doc.records.get('a')!.x).toEqual(add(originalX, fromNumber(2)));
  });
  it('clones native asset metadata rather than retaining mutable SDK objects', () => {
    const { editor, callback } = rig();
    const file: any = { id: 'image', dataURL: 'data:image/png;base64,AAAA', mimeType: 'image/png', created: 1 };
    callback([], { image: file }); file.dataURL = 'data:image/png;base64,BBBB';
    expect(editor.doc.files.image.dataURL).toBe('data:image/png;base64,AAAA');
    callback([], { image: file }); expect(editor.doc.files.image.dataURL).toBe(file.dataURL);
  });
});
describe('dirty revisions and bounded save queue', () => {
  it('an older save cannot mark newer unflushed changes saved', async () => {
    const writes: { text: string; done: () => void }[] = [];
    const editor = new InfiniteEditor(emptyDocument(), text => new Promise<void>(done => writes.push({ text, done })));
    editor.doc.name = 'A'; editor.scheduleSave(); const a = editor.flushSave();
    editor.doc.name = 'B'; editor.scheduleSave(); writes[0].done(); await a;
    expect(editor.saveStatus).toBe('Salvando…');
    const b = editor.flushSave(); expect(JSON.parse(writes[1].text).name).toBe('B');
    writes[1].done(); await b; expect(editor.saveStatus).toBe('Salvo neste navegador');
  });
  it('coalesces pending snapshots and stores assets separately from metadata', async () => {
    const writes: { text: string; files: any; done: () => void }[] = [];
    const editor = new InfiniteEditor(emptyDocument(), (text, files) => new Promise<void>(done => writes.push({ text, files, done })));
    editor.doc.files = { image: { id: 'image', dataURL: 'data:image/png;base64,AAAA', mimeType: 'image/png', created: 1 } as any };
    editor.scheduleSave(); const jobs = [editor.flushSave()];
    for (let i = 0; i < 20; i++) { editor.doc.name = `latest-${i}`; editor.scheduleSave(); jobs.push(editor.flushSave()); }
    expect(writes).toHaveLength(1); writes[0].done(); await Promise.resolve();
    expect(writes).toHaveLength(2); expect(JSON.parse(writes[1].text).name).toBe('latest-19');
    expect(JSON.parse(writes[1].text).files).toEqual({}); expect(writes[1].files.image).toBe(editor.doc.files.image);
    writes[1].done(); await Promise.all(jobs); expect(editor.saveStatus).toBe('Salvo neste navegador');
  });
  it('hands a flush arriving during writer shutdown to a new writer', async () => {
    const writes: { text: string; done: () => void }[] = [];
    const editor = new InfiniteEditor(emptyDocument(), text => new Promise<void>(done => writes.push({ text, done })));
    editor.doc.name = 'A'; editor.scheduleSave(); const a = editor.flushSave();
    writes[0].done(); let b!: Promise<void>;
    await Promise.resolve().then(() => { editor.doc.name = 'B'; editor.scheduleSave(); b = editor.flushSave(); });
    expect(writes).toHaveLength(2); expect(JSON.parse(writes[1].text).name).toBe('B');
    writes[1].done(); await a; await b; expect(editor.saveStatus).toBe('Salvo neste navegador');
  });
  it('does not retain superseded save errors or clear unrelated errors on recovery', async () => {
    const writes: { done: () => void; fail: (error: Error) => void }[] = [];
    const editor = new InfiniteEditor(emptyDocument(), () => new Promise<void>((done, fail) => writes.push({ done, fail })));
    editor.scheduleSave(); const a = editor.flushSave(); editor.scheduleSave(); const b = editor.flushSave();
    writes[0].fail(new Error('old save failed')); await Promise.resolve(); writes[1].done(); await a; await b;
    expect(editor.error).toBe(''); expect(editor.saveStatus).toBe('Salvo neste navegador');
    editor.scheduleSave(); const c = editor.flushSave(); writes[2].fail(new Error('latest failed')); await c;
    expect(editor.error).toContain('latest failed');
    editor.onError('unrelated rendering issue'); editor.scheduleSave(); const d = editor.flushSave(); writes[3].done(); await d;
    expect(editor.error).toBe('unrelated rendering issue'); expect(editor.saveStatus).toBe('Salvo neste navegador');
  });
  it('reports serialization failures without claiming success or writing an unloadable save', async () => {
    const persist = vi.fn(async () => {}), editor = new InfiniteEditor(emptyDocument(), persist);
    editor.doc.bookmarks = Array.from({ length: 10001 }, (_, i) => ({ id: `${i}`, name: '', camera: homeCamera() }));
    editor.scheduleSave(); await editor.flushSave();
    expect(persist).not.toHaveBeenCalled(); expect(editor.saveStatus).toBe('Falha ao salvar'); expect(editor.error).toContain('preservado');
  });
});
