import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { loadAutosave } from './editor/autosave';
import { initTheme } from './editor/theme';
import './styles.css';

// index.html sets the theme before the first paint; this covers pages served without that script.
initTheme();

/** Saves the autosaved setup as a file, so a setup that triggers the error can be attached to a report. */
async function downloadAutosave() {
  const text = await loadAutosave().catch(() => undefined);
  if (!text) { alert('No autosaved setup found in this browser.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = 'cryoschem-autosave.json';
  a.click();
}

/**
 * Last-resort error screen instead of a blank page. The autosave (IndexedDB) holds the last good setup, so a reload
 * usually restores the work; the message is shown so it can be reported.
 */
class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={{ padding: 32, maxWidth: 720, fontFamily: 'system-ui, sans-serif', lineHeight: 1.5 }}>
        <h1 style={{ fontSize: 20 }}>CryoSchem stopped with an error</h1>
        <p>Your last autosaved setup is kept in this browser. Reload the page to continue from it.
          If the error comes back, please report it with the message below at{' '}
          <a href="https://github.com/aleaj/cryoschem/issues">github.com/aleaj/cryoschem/issues</a>.</p>
        <pre style={{ whiteSpace: 'pre-wrap', background: 'var(--hover, #f1f5f9)', padding: 12, borderRadius: 6, fontSize: 12 }}>
          {String(error.stack ?? error.message)}
        </pre>
        <button onClick={() => location.reload()}>Reload</button>{' '}
        <button onClick={() => void downloadAutosave()} title="If the error returns right after reloading, the saved setup may cause it: keep a copy and attach it to the report">Download the autosaved setup</button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
