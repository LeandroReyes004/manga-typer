import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { DiagnosticsMonitor } from './components/DiagnosticsMonitor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { errorMonitor } from './services/error-monitor';
import './index.css';

// Install global runtime, promise, console, fetch, and desktop error capture before React mounts
errorMonitor.install();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
      <DiagnosticsMonitor />
    </ErrorBoundary>
  </StrictMode>,
);
