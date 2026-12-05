import { useCallback, useEffect, useRef, useState } from 'react';
import { Excalidraw, MainMenu, WelcomeScreen } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { InfiniteEditor } from './engine/editor';
import { emptyDocument } from './engine/document';
import { deserialize, loadLocal, serialize, exportLocalRecovery } from './engine/persistence';
import { zoomLabel } from './engine/camera';
import { WorldLayer } from './components/WorldLayer';
import '@excalidraw/excalidraw/index.css';
import './styles.css';

declare global {
  interface Window { __atlas?: InfiniteEditor; EXCALIDRAW_ASSET_PATH: string }
}
export default function App() {
  const [engine, setEngine] = useState<InfiniteEditor | null>(null);
  const [, update] = useState(0);
  const [viewsOpen, setViewsOpen] = useState(true);
  const [help, setHelp] = useState(false);
  const [viewName, setViewName] = useState('');
  const [loadError, setLoadError] = useState('');
  const [presentation, setPresentation] = useState(false);
  const [slide, setSlide] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const render = useCallback(() => update(v => v + 1), []);
  useEffect(() => {
    let alive = true;
    loadLocal().then(text => {
      if (!alive) return;
      const instance = new InfiniteEditor(text ? deserialize(text) : emptyDocument());
      instance.onUpdate = render;
      if (!text) instance.demo();
      setEngine(instance);
      if (import.meta.env.DEV || import.meta.env.MODE === 'test') window.__atlas = instance;
    }).catch(error => { if (alive) setLoadError(`Não foi possível abrir o atlas salvo: ${String(error)}. Seus dados não foram sobrescritos.`); });
    return () => { alive = false; };
  }, [render]);
  const connect = useCallback((api: ExcalidrawImperativeAPI) => engine?.connect(api), [engine]);
  useEffect(() => {
    const stage = stageRef.current;
    if (!engine || !stage) return;
    const resize = new ResizeObserver(([entry]) => engine.setView({ width: entry.contentRect.width, height: entry.contentRect.height }));
    resize.observe(stage);
    let pendingDelta = 0, anchor = { x: 0, y: 0 }, raf = 0;
    const wheel = (event: WheelEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('canvas, .world-layer')) return;
      event.preventDefault(); event.stopPropagation();
      if (engine.busy) return;
      const bounds = stage.getBoundingClientRect();
      anchor = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
      if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
        const state = engine.api!.getAppState();
        engine.api!.updateScene({ appState: { scrollX: state.scrollX - (event.deltaY + event.deltaX) * unit / state.zoom.value } });
        return;
      }
      pendingDelta -= event.deltaY * unit / (event.ctrlKey ? 180 : 360);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; engine.zoom(Math.max(-12, Math.min(12, pendingDelta)), anchor); pendingDelta = 0; });
    };
    const down = (event: PointerEvent) => {
      if (event.target instanceof HTMLCanvasElement) { engine.pointerDown = true; engine.commit(); }
    };
    const up = () => {
      if (!engine.pointerDown) return;
      engine.pointerDown = false;
      setTimeout(() => { engine.commit(); if (!engine.busy) engine.project(); }, 30);
    };
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, [contenteditable="true"]')) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); event.stopPropagation(); event.shiftKey ? engine.redo() : engine.undo(); }
      else if (mod && event.key.toLowerCase() === 'y') { event.preventDefault(); event.stopPropagation(); engine.redo(); }
      else if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); engine.exportDocument(); }
      else if (mod && event.key.toLowerCase() === 'o') { event.preventDefault(); event.stopPropagation(); inputRef.current?.click(); }
      else if (['+', '=', '-'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); engine.zoom(event.key === '-' ? -0.5 : 0.5); }
      else if (event.key === 'Home') { event.preventDefault(); event.stopPropagation(); engine.home(); }
      else if (event.key === '?') setHelp(true);
    };
    const visibility = () => { if (document.visibilityState === 'hidden') void engine.flushSave(); };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (engine.saveStatus !== 'Salvo neste navegador') { void engine.flushSave(); event.preventDefault(); event.returnValue = ''; }
    };
    stage.addEventListener('wheel', wheel, { capture: true, passive: false });
    stage.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key, true);
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      resize.disconnect(); cancelAnimationFrame(raf);
      stage.removeEventListener('wheel', wheel, true); stage.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key, true); window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [engine]);
  // Presentation uses the very same camera/bookmarks; navigation never changes a drawing.
  const showSlide = useCallback((index: number) => {
    if (!engine?.doc.bookmarks.length) return;
    const next = (index + engine.doc.bookmarks.length) % engine.doc.bookmarks.length;
    setSlide(next); engine.navigate(engine.doc.bookmarks[next].camera);
  }, [engine]);
  useEffect(() => {
    if (!presentation) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPresentation(false);
      if (event.key === 'ArrowRight' || event.key === ' ') { event.preventDefault(); showSlide(slide + 1); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); showSlide(slide - 1); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [presentation, slide, showSlide]);
  if (loadError) return <main className="loading"><h1>Seu atlas está protegido.</h1><p>{loadError}</p><button onClick={() => location.reload()}>Tentar novamente</button><button onClick={() => { void exportLocalRecovery().catch(error => setLoadError(`Falha ao exportar a recuperação: ${String(error)}. Os dados não foram apagados.`)); }}>Exportar dados para recuperação</button></main>;
  if (!engine) return <main className="loading"><span className="brand-mark">∞</span><p>Abrindo seu atlas…</p></main>;
  const doc = engine.doc, nativeGeneration = engine.nativeGeneration;
  const saveBookmark = () => { engine.bookmark(viewName); setViewName(''); };
  const confirmReplace = () => !engine.count || confirm('Substituir o atlas atual? Exporte uma cópia antes de continuar, se quiser preservá-lo.');
  return <main className={`app ${presentation ? 'presenting' : ''}`}>
    <header className="topbar">
      <div className="identity"><span className="brand-mark">∞</span><strong>atlas</strong><span className="divider" /><input className="document-title" aria-label="Nome do atlas" value={doc.name} onChange={e => { doc.name = e.target.value; engine.scheduleSave(); render(); }} maxLength={100} /></div>
      <div className="top-actions"><span className={`save-state ${engine.saveStatus === 'Falha ao salvar' ? 'failed' : ''}`} role="status"><i />{engine.saveStatus}</span><button onClick={() => inputRef.current?.click()}>Abrir</button><button onClick={() => engine.exportDocument()} title="Salvar todas as escalas (Ctrl+S)">Exportar atlas</button><button className={viewsOpen ? 'active' : ''} onClick={() => setViewsOpen(!viewsOpen)}>Vistas <span className="badge">{doc.bookmarks.length}</span></button><button className="icon-button" onClick={() => setHelp(true)} aria-label="Ajuda">?</button></div>
    </header>
    <section className="workspace">
      <div className="canvas-stage" ref={stageRef} data-testid="canvas-stage">
        <WorldLayer doc={doc} view={engine.view} editingTextId={engine.editingTextId} onError={engine.onError} />
        <Excalidraw
          key={nativeGeneration}
          excalidrawAPI={connect}
          onChange={(elements, state, files) => { if (nativeGeneration !== engine.nativeGeneration) return; try { engine.onChange(elements, state, files, nativeGeneration); } catch (error) { engine.onError(String(error)); } }}
          initialData={{ appState: { viewBackgroundColor: '#f8f7f4', currentItemFontFamily: 2, currentItemRoughness: 0, currentItemStrokeColor: '#343a40' } }}
          langCode="pt-BR"
          handleKeyboardGlobally
          theme="light"
          viewModeEnabled={presentation}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, clearCanvas: false, toggleTheme: false, changeViewBackgroundColor: false } }}
        >
          <MainMenu>
            <MainMenu.Item onSelect={() => { if (confirmReplace()) engine.replace(emptyDocument()); }}>Novo atlas</MainMenu.Item>
            <MainMenu.Item onSelect={() => inputRef.current?.click()}>Abrir atlas ou Excalidraw…</MainMenu.Item>
            <MainMenu.Item onSelect={() => engine.exportDocument()}>Exportar atlas completo</MainMenu.Item>
            <MainMenu.Item onSelect={() => engine.exportView()}>Exportar cena local (.excalidraw)</MainMenu.Item>
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.Separator />
            <MainMenu.Item onSelect={() => { if (confirmReplace()) engine.demo(); }}>Explorar demonstração</MainMenu.Item>
            <MainMenu.Item onSelect={() => setHelp(true)}>Como navegar</MainMenu.Item>
            <MainMenu.DefaultItems.Help />
          </MainMenu>
          <WelcomeScreen><WelcomeScreen.Center><WelcomeScreen.Center.Heading>Uma ideia pode conter um universo.</WelcomeScreen.Center.Heading><WelcomeScreen.Center.Menu><WelcomeScreen.Center.MenuItem onSelect={() => engine.demo()}>Explorar demonstração</WelcomeScreen.Center.MenuItem></WelcomeScreen.Center.Menu></WelcomeScreen.Center></WelcomeScreen>
        </Excalidraw>
        <div className="canvas-caption"><span className="live-dot" /> UM CANVAS. TODAS AS ESCALAS.</div>
        <div className="bottom-controls">
          <div className="control-group zoom-control"><button aria-label="Afastar" onClick={() => engine.zoom(-1)}>−</button><output data-testid="zoom-label" title={`Expoente binário da câmera: ${doc.camera.e}`}>{zoomLabel(doc.camera)}</output><button aria-label="Aproximar" onClick={() => engine.zoom(1)}>+</button><span className="mini-divider" /><button onClick={() => engine.home()} title="Origem (Home)" aria-label="Voltar à origem">⌂</button></div>
          <div className="control-group"><button aria-label="Desfazer" disabled={!engine.history.canUndo} onClick={() => engine.undo()}>↶</button><button aria-label="Refazer" disabled={!engine.history.canRedo} onClick={() => engine.redo()}>↷</button></div>
        </div>
        <div className="canvas-status"><span>{engine.count} elementos</span><span>·</span><span>{[...engine.baseline.values()].filter(e => !e.isDeleted).length} na edição local</span><span className="depth">2<sup>{-doc.camera.e}</sup></span></div>
        {!presentation && <div className="navigation-hint">Role para explorar <span>·</span> Espaço + arraste para mover</div>}
      </div>
      {viewsOpen && !presentation && <aside className="views-panel">
        <div className="panel-heading"><div><span className="eyebrow">SEU MAPA</span><h2>Vistas salvas</h2></div><button className="icon-button" aria-label="Fechar vistas" onClick={() => setViewsOpen(false)}>×</button></div>
        <p className="panel-description">Guarde um ponto no espaço.<br />Volte a qualquer profundidade.</p>
        <form className="add-view" onSubmit={event => { event.preventDefault(); saveBookmark(); }}><input aria-label="Nome da vista" placeholder="Nome desta vista…" value={viewName} onChange={e => setViewName(e.target.value)} maxLength={100} /><button type="submit" aria-label="Salvar vista">+</button></form>
        <div className="view-list">{doc.bookmarks.map((bookmark, index) => <div className={`view-card ${bookmark.camera.e === doc.camera.e ? 'nearby' : ''}`} key={bookmark.id}><button className="view-link" onClick={() => engine.navigate(bookmark.camera)}><span className="view-number">{String(index + 1).padStart(2, '0')}</span><span><strong>{bookmark.name}</strong><small>{zoomLabel(bookmark.camera)}</small></span><span className="view-arrow">↗</span></button><button className="remove-view" aria-label={`Excluir vista ${bookmark.name}`} onClick={() => engine.removeBookmark(bookmark.id)}>×</button></div>)}</div>
        {!doc.bookmarks.length && <p className="empty-views">Sua próxima parada começa aqui.<br />Salve a vista atual no botão +.</p>}
        <div className="panel-bottom"><button className="primary" disabled={!doc.bookmarks.length} onClick={() => { setPresentation(true); showSlide(0); }}>▷ Apresentar vistas</button><div className="insight"><span>∞</span><p>Mais perto, novas ideias.<br /><strong>Sem um teto fixo de zoom.</strong></p></div></div>
      </aside>}
    </section>
    {presentation && <div className="presentation-bar"><button aria-label="Vista anterior" onClick={() => showSlide(slide - 1)}>←</button><span>{doc.bookmarks[slide]?.name} · {slide + 1}/{doc.bookmarks.length}</span><button aria-label="Próxima vista" onClick={() => showSlide(slide + 1)}>→</button><button onClick={() => setPresentation(false)}>Sair · Esc</button></div>}
    {engine.error && <div className="error-toast" role="alert"><span>{engine.error}</span><button onClick={() => { window.dispatchEvent(new Event('atlas-retry-resources')); if (engine.saveStatus === 'Falha ao salvar') void engine.flushSave(); }}>Tentar novamente</button><button onClick={() => { engine.error = ''; render(); }}>Fechar</button></div>}
    <input ref={inputRef} type="file" hidden accept=".json,.excalidraw" data-testid="import-file" onChange={async event => { const file = event.target.files?.[0]; event.target.value = ''; if (!file || !confirmReplace()) return; try { if (file.size > 100_000_000) throw new Error('Arquivo maior que 100 MB.'); await engine.importText(await file.text()); } catch (error) { engine.onError(String(error)); } }} />
    {help && <div className="modal-backdrop" onClick={() => setHelp(false)}><section className="help-dialog" role="dialog" aria-modal="true" aria-label="Como usar o Atlas" onClick={e => e.stopPropagation()}><button className="close-dialog" aria-label="Fechar ajuda" onClick={() => setHelp(false)}>×</button><span className="eyebrow">EXCALIDRAW + ESPAÇO MULTIESCALA</span><h1>Entre nos detalhes.<br />Sem sair da ideia.</h1><div className="shortcuts"><p><kbd>Scroll</kbd><span>Aproximar e afastar sob o cursor</span></p><p><kbd>Espaço + arraste</kbd><span>Mover o canvas</span></p><p><kbd>+ / −</kbd><span>Zoom no centro da tela</span></p><p><kbd>Home</kbd><span>Voltar à origem</span></p><p><kbd>Ctrl + Z / Shift + Z</kbd><span>Desfazer / refazer entre escalas</span></p><p><kbd>Ctrl + S</kbd><span>Exportar todas as profundidades</span></p></div><p>As ferramentas do Excalidraw editam uma região local. Formas muito grandes ou pequenas continuam no documento; aproxime-se da escala delas para editar. O zoom pausa durante desenho ou edição de texto.</p><p><strong>Seus dados ficam neste navegador.</strong> Exporte um arquivo <code>.atlas.json</code> para guardar uma cópia completa. Exportações nativas representam apenas a cena local.</p><details><summary>Limites desta versão</summary><p>Não há colaboração WebSocket nesta versão. Textos muito ampliados usam os contornos vetoriais das fontes locais. Emojis do sistema e fontes personalizadas sem arquivo local ainda têm limitações. Imagens ampliadas preservam os pixels, recortes e cantos arredondados por amostragem limitada à tela; SVGs importados como imagem são rasterizados nesse modo. Curvas de outros objetos gigantes ainda podem ser simplificadas. Há orçamentos de contornos, resolução de imagens e memória, com aviso quando excedidos. Bindings entre escalas muito distantes, pinch de dois dedos e animações de apresentação ainda exigem integração adicional. A precisão é exata para posição/escala, mas a geometria local segue os números do Excalidraw. O limite prático é memória e processamento, não uma porcentagem fixa de zoom.</p></details><button className="primary" onClick={() => setHelp(false)}>Vamos explorar</button></section></div>}
  </main>;
}
