import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/archivo/standard.css';
import App from './App';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { void error; void info; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" style={{ font: '16px/1.5 system-ui,sans-serif', color: '#7a2e12', background: '#fff4ec', border: '1px solid #f0c9b0', borderRadius: '10px', margin: '20px', padding: '16px 18px' }}>
        <p style={{ margin: '0 0 12px' }}>Se ha producido un error inesperado en la interfaz ({this.state.error.message}).</p>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: '8px 14px', border: '1.5px solid #000', background: '#fff', color: '#000', fontWeight: 700, cursor: 'pointer' }}>Recargar calculadora</button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><ErrorBoundary><App/></ErrorBoundary></React.StrictMode>);

// Offline support for the published build only. The worker caches static files, never clinical data.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* the app works online without it */ }); });
}
