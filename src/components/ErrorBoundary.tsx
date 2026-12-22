import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, RefreshCw, RotateCcw } from 'lucide-react';
import { errorMonitor } from '../services/error-monitor';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  copied: boolean;
}

/**
 * Top-level React Error Boundary so unexpected render crashes never leave a blank screen.
 * Logs details into `errorMonitor` (with automatic secret redaction) and offers 1-click recovery.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: '',
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error.message || 'Error inesperado en la interfaz',
      errorStack: error.stack || '',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    errorMonitor.report({
      level: 'error',
      source: 'react',
      message: error.message || 'Crash de componente React',
      details: info.componentStack?.slice(0, 1000) ?? undefined,
      stack: error.stack,
    });
  }

  private handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(errorMonitor.buildDiagnosticReport());
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Clipboard blocked
    }
  };

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '', errorStack: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6 text-zinc-100">
        <div className="w-full max-w-xl space-y-4 rounded-xl border border-rose-500/40 bg-zinc-900/90 p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-rose-500/15 p-2.5 text-rose-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-semibold text-zinc-100">
                Se capturó un error inesperado en Manga Typer
              </h1>
              <p className="mt-1 text-xs text-zinc-400">
                Tu trabajo guardado en IndexedDB sigue intacto. Puedes intentar recuperar la
                interfaz o copiar el reporte de diagnóstico (las API Keys se ocultan
                automáticamente).
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-rose-300">
            <div className="font-semibold">{this.state.errorMessage}</div>
            {this.state.errorStack && (
              <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-[10px] text-zinc-400">
                {this.state.errorStack}
              </pre>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reintentar interfaz</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Recargar app</span>
            </button>
            <button
              type="button"
              onClick={() => void this.handleCopyReport()}
              className="ml-auto flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-indigo-500/60 hover:text-indigo-200"
            >
              {this.state.copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{this.state.copied ? 'Reporte copiado' : 'Copiar reporte'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
