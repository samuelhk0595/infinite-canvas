import { CaptureUpdateAction, convertToExcalidrawElements, restoreElements } from '@excalidraw/excalidraw';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ActionName } from '@excalidraw/excalidraw/actions/types';
import { add, fromNumber, shift } from './dyadic';
import { homeCamera, zoomAt, type Camera, type Point, type Viewport } from './camera';
import { captureElement, DocumentHistory, elementSignature, sceneProjection, emptyDocument, type Element, type InfiniteDocument } from './document';
import { deserialize, download, saveLocal, serialize } from './persistence';

export class InfiniteEditor {
  doc: InfiniteDocument;
  view: Viewport = { width: 1200, height: 800 };
  api: ExcalidrawImperativeAPI | null = null;
  history = new DocumentHistory();
  epoch = 0;
  projectionCamera: Camera;
  baseline = new Map<string, Element>();
  pointerDown = false;
  editingTextId: string | null = null;
  saveStatus = 'Salvo neste navegador';
  error = '';
  onUpdate = () => {};
  onError = (message: string) => { this.error = message; this.onUpdate(); };
  private historyTimer?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private saving: Promise<void> = Promise.resolve();
  private saveRevision = 0;
  private syncing = false;
  private ready = false;
  private lastScroll = { x: 0, y: 0, z: 1 };
  private loadedIds = new Set<string>();
  private resetCount = 0;
  constructor(doc = emptyDocument()) { this.doc = doc; this.projectionCamera = doc.camera; }
  get count() { return [...this.doc.records.values()].filter(r => !r.element.isDeleted).length; }
  get busy() {
    if (!this.api) return true;
    const state = this.api.getAppState();
    return this.pointerDown || !!state.editingTextElement || !!state.editingLinearElement || !!state.croppingElementId || !!state.newElement || !!state.multiElement || !!state.resizingElement;
  }
  connect(api: ExcalidrawImperativeAPI) {
    if (this.api === api) return;
    this.api = api;
    const register = (name: ActionName, label: string, fn: () => void) => api.registerAction({ name, label, trackEvent: false, perform: () => { queueMicrotask(fn); return false; } });
    register('undo', 'Desfazer no atlas', () => this.undo());
    register('redo', 'Refazer no atlas', () => this.redo());
    register('zoomIn', 'Aproximar', () => this.zoom(0.5));
    register('zoomOut', 'Afastar', () => this.zoom(-0.5));
    register('resetZoom', 'Voltar à origem', () => this.home());
    register('zoomToFit', 'Visão inicial', () => this.home());
    register('saveToActiveFile', 'Salvar atlas', () => this.exportDocument());
    register('saveFileToDisk', 'Salvar atlas', () => this.exportDocument());
    requestAnimationFrame(() => {
      api.addFiles(Object.values(this.doc.files));
      this.ready = true;
      this.project();
    });
  }
  setView(view: Viewport) {
    if (view.width === this.view.width && view.height === this.view.height) return;
    this.view = view;
    if (this.api && this.ready && !this.busy) this.project();
    this.onUpdate();
  }
  project() {
    if (!this.api || !this.ready) return;
    this.epoch++;
    this.projectionCamera = this.doc.camera;
    const elements = sceneProjection(this.doc, this.view, this.epoch);
    this.baseline = new Map(elements.map(el => [el.id, structuredClone(el)]));
    const state = this.api.getAppState();
    const selectedElementIds = Object.fromEntries(Object.keys(state.selectedElementIds).filter(id => this.baseline.has(id)).map(id => [id, true as const]));
    for (const el of elements) this.loadedIds.add(el.id);
    // Stock Excalidraw Store retains absent elements as tombstones. Periodic idle
    // reset prevents unbounded retention; our history/document stay authoritative.
    if (this.loadedIds.size > 2000 && ++this.resetCount % 100 === 0 && !this.busy) {
      this.syncing = true;
      this.api.resetScene();
      this.api.addFiles(Object.values(this.doc.files));
      this.loadedIds = new Set(elements.map(el => el.id));
      this.syncing = false;
    }
    this.lastScroll = { x: this.view.width / (2 * this.doc.camera.z), y: this.view.height / (2 * this.doc.camera.z), z: this.doc.camera.z };
    this.api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER, appState: {
      scrollX: this.view.width / (2 * this.doc.camera.z), scrollY: this.view.height / (2 * this.doc.camera.z),
      zoom: { value: this.doc.camera.z as AppState['zoom']['value'] },
      selectedElementIds, selectedLinearElement: null, viewBackgroundColor: '#f8f7f4',
    } });
    this.api.history.clear();
    this.onUpdate();
  }
  onChange = (elements: readonly Element[], state: AppState, files: BinaryFiles) => {
    if (!this.api || !this.ready || this.syncing) return;
    // onChange is asynchronous. Generation tags reject callbacks from old projections.
    if (elements.some(el => this.doc.records.has(el.id) && el.customData?.__atlasEpoch != null && el.customData.__atlasEpoch !== this.epoch && el.customData.__atlasEpoch !== this.baseline.get(el.id)?.customData?.__atlasEpoch)) return;
    let changed = false;
    const incomingIds = new Set(elements.map(el => el.id));
    const oldOrder = [...this.baseline.keys()].filter(id => incomingIds.has(id));
    const newOrder = elements.filter(el => this.baseline.has(el.id)).map(el => el.id);
    const reordered = oldOrder.some((id, i) => id !== newOrder[i]);
    if (reordered) this.history.begin(this.doc.records);
    for (const element of elements) {
      const base = this.baseline.get(element.id);
      if (base && elementSignature(base) === elementSignature(element)) continue;
      if (!base && element.isDeleted && !this.doc.records.has(element.id)) continue;
      this.history.begin(this.doc.records);
      const previous = this.doc.records.get(element.id);
      this.doc.records.set(element.id, captureElement(element, this.projectionCamera, previous));
      this.baseline.set(element.id, structuredClone(element));
      changed = true;
    }
    let filesChanged = false;
    for (const [id, file] of Object.entries(files)) if (this.doc.files[id]?.dataURL !== file.dataURL) { filesChanged = true; break; }
    if (filesChanged) { this.doc.files = { ...this.doc.files, ...files }; changed = true; }
    const textId = state.editingTextElement?.id ?? null;
    const textChanged = textId !== this.editingTextId;
    this.editingTextId = textId;
    // Native hand/space panning is allowed; use its finite offset without rebasing
    // a live pointer gesture. Commit a new local projection only when idle.
    let cameraChanged = false;
    if (Math.abs(state.scrollX - this.lastScroll.x) > 1e-7 || Math.abs(state.scrollY - this.lastScroll.y) > 1e-7 || Math.abs(state.zoom.value - this.lastScroll.z) > 1e-7) {
      const z = state.zoom.value;
      this.lastScroll = { x: state.scrollX, y: state.scrollY, z };
      const normalize = Math.floor(Math.log2(z));
      this.doc.camera = {
        x: add(this.projectionCamera.x, shift(fromNumber(this.view.width / (2 * z) - state.scrollX), this.projectionCamera.e)),
        y: add(this.projectionCamera.y, shift(fromNumber(this.view.height / (2 * z) - state.scrollY), this.projectionCamera.e)),
        e: this.projectionCamera.e - normalize, z: z / 2 ** normalize,
      };
      cameraChanged = true;
    }
    if (reordered) {
      const residentIds = new Set(elements.map(el => el.id));
      const queue = elements.map(el => this.doc.records.get(el.id)).filter(r => r != null);
      this.doc.records = new Map([...this.doc.records.values()].map(r => {
        const next = residentIds.has(r.id) ? queue.shift()! : r;
        return [next.id, next];
      }));
      changed = true;
    }
    this.baseline = new Map(elements.map(el => [el.id, structuredClone(el)]));
    if (changed) {
      clearTimeout(this.historyTimer);
      this.historyTimer = setTimeout(() => { if (!this.pointerDown) { this.history.commit(this.doc.records); this.onUpdate(); } }, 600);
    }
    if (changed || cameraChanged) this.scheduleSave();
    if (changed || cameraChanged || textChanged) this.onUpdate();
  };
  commit() { clearTimeout(this.historyTimer); this.history.commit(this.doc.records); }
  zoom(octaves: number, point: Point = { x: this.view.width / 2, y: this.view.height / 2 }) {
    if (this.busy) return;
    try {
      this.commit();
      const camera = zoomAt(this.doc.camera, octaves, point, this.view);
      // Build before assigning, so allocation/resource errors preserve the last view.
      sceneProjection({ ...this.doc, camera }, this.view, this.epoch + 1);
      this.doc.camera = camera;
      this.project(); this.scheduleSave();
    } catch (error) { this.onError(String(error)); }
  }
  navigate(camera: Camera) {
    if (this.busy) return;
    try {
      sceneProjection({ ...this.doc, camera }, this.view, this.epoch + 1);
      this.commit(); this.doc.camera = { ...camera }; this.project(); this.scheduleSave();
    } catch (error) { this.onError(String(error)); }
  }
  home() { this.navigate(homeCamera()); }
  undo() {
    if (this.busy) return;
    this.doc.records = this.history.undo(this.doc.records); this.project(); this.scheduleSave();
  }
  redo() {
    if (this.busy) return;
    this.doc.records = this.history.redo(this.doc.records); this.project(); this.scheduleSave();
  }
  bookmark(name: string) {
    this.doc.bookmarks.push({ id: crypto.randomUUID(), name: name.trim() || `Vista ${this.doc.bookmarks.length + 1}`, camera: { ...this.doc.camera } });
    this.scheduleSave(); this.onUpdate();
  }
  removeBookmark(id: string) { this.doc.bookmarks = this.doc.bookmarks.filter(b => b.id !== id); this.scheduleSave(); this.onUpdate(); }
  replace(doc: InfiniteDocument) {
    sceneProjection(doc, this.view, this.epoch + 1); // fail before touching the current document
    this.syncing = true;
    this.api?.resetScene();
    this.doc = doc; this.history.clear(); this.baseline.clear(); this.loadedIds.clear();
    this.api?.addFiles(Object.values(doc.files));
    this.syncing = false;
    this.project(); this.scheduleSave();
  }
  async importText(text: string) {
    const data = JSON.parse(text);
    if (data.type === 'atlas-infinite') return this.replace(deserialize(text));
    if (data.type !== 'excalidraw' || !Array.isArray(data.elements)) throw new Error('Escolha um arquivo .atlas.json ou .excalidraw.');
    const elements = restoreElements(data.elements, null, { repairBindings: true });
    const doc = emptyDocument();
    doc.files = data.files ?? {};
    for (const el of elements) doc.records.set(el.id, captureElement(el, homeCamera()));
    this.replace(deserialize(serialize(doc)));
  }
  exportDocument() { this.commit(); download(new Blob([serialize(this.doc)], { type: 'application/json' }), `${this.doc.name}.atlas.json`); }
  exportView() {
    const elements = sceneProjection(this.doc, this.view, this.epoch).map(el => ({ ...el, customData: undefined }));
    download(new Blob([JSON.stringify({ type: 'excalidraw', version: 2, source: 'atlas-infinite', elements, appState: { viewBackgroundColor: '#f8f7f4' }, files: this.doc.files })], { type: 'application/json' }), `${this.doc.name}-vista-local.excalidraw`);
  }
  scheduleSave() {
    this.saveStatus = 'Salvando…';
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { void this.flushSave(); }, 350);
  }
  async flushSave() {
    clearTimeout(this.saveTimer);
    const revision = ++this.saveRevision;
    const text = serialize(this.doc);
    this.saving = this.saving.catch(() => {}).then(() => saveLocal(text));
    try { await this.saving; if (revision === this.saveRevision) { this.saveStatus = 'Salvo neste navegador'; this.onUpdate(); } }
    catch { this.saveStatus = 'Falha ao salvar'; this.onError('Não foi possível salvar neste navegador. Exporte o atlas para não perder suas alterações.'); }
  }
  /** Deterministic diagnostics used by browser tests; never creates a second model. */
  addElements(elements: Element[]) {
    this.commit(); this.history.begin(this.doc.records);
    for (const el of elements) this.doc.records.set(el.id, captureElement(el, this.doc.camera));
    this.commit(); this.project(); this.scheduleSave();
  }
  demo() {
    const doc = emptyDocument(); doc.name = 'Uma ideia, infinitas escalas';
    const scenes = [
      { e: 0, title: 'UM UNIVERSO DE IDEIAS', subtitle: 'Aproxime o centro. Há muito mais aqui.', color: '#d0bfff' },
      { e: -12, title: 'DO SISTEMA AO DETALHE', subtitle: 'O mesmo espaço. Outra escala.', color: '#a5d8ff' },
      { e: -40, title: 'ALÉM DO ZOOM CONVENCIONAL', subtitle: 'Cada desenho preserva suas coordenadas.', color: '#96f2d7' },
      { e: -1200, title: 'ALÉM DO PONTO FLUTUANTE', subtitle: '2¹²⁰⁰ vezes mais perto da origem.', color: '#ffec99' },
    ];
    for (const [i, scene] of scenes.entries()) {
      const camera = { ...homeCamera(), e: scene.e };
      const elements = convertToExcalidrawElements([
        { type: 'rectangle', x: -340, y: -180, width: 680, height: 360, strokeColor: '#343a40', backgroundColor: 'transparent', fillStyle: 'solid', roughness: 0, strokeWidth: 2, roundness: null },
        { type: 'rectangle', x: -310, y: -150, width: 8, height: 70, strokeColor: scene.color, backgroundColor: scene.color, fillStyle: 'solid', roughness: 0 },
        { type: 'text', x: -280, y: -140, text: scene.title, fontSize: 24, fontFamily: 2, strokeColor: '#343a40' },
        { type: 'text', x: -280, y: -95, text: scene.subtitle, fontSize: 18, fontFamily: 2, strokeColor: '#868e96' },
        { type: 'ellipse', x: -20, y: -20, width: 40, height: 40, strokeColor: '#7950f2', backgroundColor: 'transparent', roughness: 0, strokeWidth: 1 },
        { type: 'text', x: -100, y: 100, text: `ESCALA 2^${-scene.e}  ·  VISTA ${i + 1}`, fontSize: 14, fontFamily: 3, strokeColor: '#868e96' },
      ]);
      for (const el of elements) doc.records.set(el.id, captureElement(el, camera));
      doc.bookmarks.push({ id: crypto.randomUUID(), name: `${i + 1}. ${['Visão geral', 'Sistema', 'Detalhe', 'Profundidade 1200'][i]}`, camera });
    }
    this.replace(doc);
  }
}
