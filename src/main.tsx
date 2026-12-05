import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
window.EXCALIDRAW_ASSET_PATH = `${import.meta.env.BASE_URL}excalidraw/`;
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(error: Error) { return { error: error.message }; }
  render() {
    return this.state.error ? <main className="loading"><h1>Não foi possível renderizar esta vista.</h1><p>{this.state.error}</p><p>O atlas salvo no navegador não foi apagado.</p><button onClick={() => location.reload()}>Reabrir</button></main> : this.props.children;
  }
}
// Resolve the legacy font alias BEFORE the SDK measures text. A late font swap
// would otherwise look like a document edit or shift text after the first zoom.
void document.fonts.load('20px Helvetica').catch(error => console.warn('Local Helvetica fallback could not load', error)).finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>);
});
