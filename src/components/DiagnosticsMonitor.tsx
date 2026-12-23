import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bug,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  Monitor,
  RefreshCw,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  errorMonitor,
  type DiagnosticEntry,
  type DiagnosticLevel,
  type SystemHealthSnapshot,
} from '../services/error-monitor';

type FilterTab = 'all' | 'error' | 'warn' | 'network';

interface DiagnosticsMonitorProps {
  variant?: 'floating' | 'inline';
}

export function DiagnosticsMonitor({ variant = 'floating' }: DiagnosticsMonitorProps) {
  const entries = useSyncExternalStore(
    (cb) => errorMonitor.subscribe(cb),
    () => errorMonitor.getEntries(),
  );

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'health' | 'logs'>('health');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [health, setHealth] = useState<SystemHealthSnapshot | null>(null);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);

  const counts = errorMonitor.getCounts();
  const isDesktop = Boolean(typeof window !== 'undefined' && window.mangaTyperDesktop?.isDesktop);

  const refreshHealth = useCallback(async () => {
    setChecking(true);
    try {
      const snap = await errorMonitor.runSelfDiagnostics();
      setHealth(snap);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void refreshHealth();
    }
  }, [open, refreshHealth]);

  // Auto-switch to logs tab when opening if there are errors
  const handleToggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && counts.errors > 0) {
        setActiveTab('logs');
      }
      return next;
    });
  };

  const handleCopyReport = async () => {
    const snap = health ?? (await errorMonitor.runSelfDiagnostics());
    const report = errorMonitor.buildDiagnosticReport(snap);
    await navigator.clipboard.writeText(report);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  };

  const handleDownloadReport = async () => {
    const snap = health ?? (await errorMonitor.runSelfDiagnostics());
    const report = errorMonitor.buildDiagnosticReport(snap);
    const blob = new Blob([report], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `manga-typer-diagnostico-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredEntries = entries.filter((e) => {
    if (filter === 'error') return e.level === 'error';
    if (filter === 'warn') return e.level === 'warn';
    if (filter === 'network') return e.source === 'network';
    return true;
  });

  const badgeStatus: 'ok' | 'warn' | 'error' =
    counts.errors > 0 ? 'error' : counts.warnings > 0 ? 'warn' : 'ok';

  const levelBadge = (level: DiagnosticLevel) => {
    if (level === 'error') {
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    }
    if (level === 'warn') {
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    }
    return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
  };

  const triggerButton = (
    <button
      type="button"
      onClick={handleToggleOpen}
      title="Abrir Monitor de Estado y Capturador de Errores"
      className={`flex shrink-0 items-center gap-1.5 border font-medium transition ${
        variant === 'inline'
          ? 'rounded-md px-2.5 py-1 text-[11px]'
          : 'gap-2 rounded-full px-3 py-1.5 text-[11px] shadow-lg backdrop-blur-md'
      } ${
        badgeStatus === 'error'
          ? 'border-rose-500/60 bg-rose-950/90 text-rose-100 hover:bg-rose-900/90'
          : badgeStatus === 'warn'
            ? 'border-amber-500/50 bg-amber-950/85 text-amber-100 hover:bg-amber-900/85'
            : 'border-zinc-700/80 bg-zinc-900/90 text-zinc-200 hover:border-emerald-500/50 hover:bg-zinc-800/95'
      }`}
    >
      <span className="relative flex h-2 w-2">
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${
            badgeStatus === 'error'
              ? 'bg-rose-400'
              : badgeStatus === 'warn'
                ? 'bg-amber-400'
                : 'bg-emerald-400'
          }`}
        />
        <span
          className={`relative inline-flex h-2 w-2 rounded-full ${
            badgeStatus === 'error'
              ? 'bg-rose-500'
              : badgeStatus === 'warn'
                ? 'bg-amber-400'
                : 'bg-emerald-400'
          }`}
        />
      </span>

      {isDesktop && <Monitor className="h-3 w-3 text-indigo-400" />}

      <span>
        {badgeStatus === 'error'
          ? `${counts.errors} ${counts.errors === 1 ? 'error' : 'errores'}`
          : badgeStatus === 'warn'
            ? `${counts.warnings} ${counts.warnings === 1 ? 'aviso' : 'avisos'}`
            : 'Sistema OK'}
      </span>
    </button>
  );

  return (
    <>
      {variant === 'inline' ? (
        triggerButton
      ) : (
        <div className="fixed right-3 bottom-3 z-40 flex items-center gap-1.5">
          {triggerButton}
        </div>
      )}

      {/* Diagnostic Drawer / Modal */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/50 p-3 backdrop-blur-[1px] sm:p-4">
          <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" />
                <h2 className="text-xs font-semibold tracking-wide text-zinc-100 uppercase">
                  Monitor de Salud y Capturador de Errores
                </h2>
                {isDesktop && (
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                    Escritorio
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyReport()}
                  className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100"
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copied ? 'Copiado' : 'Copiar reporte'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadReport()}
                  className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100"
                >
                  <Download className="h-3 w-3" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/50 px-3 py-1.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('health')}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    activeTab === 'health'
                      ? 'bg-indigo-600/25 text-indigo-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Estado del Sistema</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('logs')}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    activeTab === 'logs'
                      ? 'bg-indigo-600/25 text-indigo-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Bug className="h-3.5 w-3.5" />
                  <span>Registro ({entries.length})</span>
                  {counts.errors > 0 && (
                    <span className="rounded-full bg-rose-500/25 px-1.5 text-[10px] font-semibold text-rose-300">
                      {counts.errors}
                    </span>
                  )}
                </button>
              </div>

              {isDesktop && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => window.mangaTyperDesktop?.openDevTools?.()}
                    className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    <Terminal className="h-3 w-3" />
                    <span>DevTools</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.mangaTyperDesktop?.openLogsFolder?.()}
                    className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>Logs</span>
                  </button>
                </div>
              )}
            </div>

            {/* Body */}
            <div className="min-h-[260px] flex-1 overflow-y-auto p-3">
              {activeTab === 'health' ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-zinc-400">
                      Último chequeo: <strong className="text-zinc-200">{health?.checkedAt ?? '—'}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={checking}
                      onClick={() => void refreshHealth()}
                      className="flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
                      <span>Ejecutar chequeo</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(health?.checks ?? []).map((chk) => (
                      <div
                        key={chk.id}
                        className="flex items-start gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5"
                      >
                        {chk.status === 'ok' ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                        ) : chk.status === 'warn' ? (
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                        ) : (
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-zinc-200">{chk.label}</div>
                          <div className="mt-0.5 text-[11px] text-zinc-400">{chk.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/30 p-2.5 text-[11px] text-zinc-400">
                    El capturador registra automáticamente errores de JavaScript, promesas sin
                    manejar, fallos de red/API (`HTTP 4xx/5xx`), fallos de React y eventos de
                    escritorio, ocultando siempre las API Keys antes de guardar o copiar reportes.
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'all', label: 'Todos' },
                          { id: 'error', label: 'Errores' },
                          { id: 'warn', label: 'Avisos' },
                          { id: 'network', label: 'Red / IA' },
                        ] as Array<{ id: FilterTab; label: string }>
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setFilter(tab.id)}
                          className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
                            filter === tab.id
                              ? 'bg-zinc-700 text-zinc-100'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {entries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => errorMonitor.clear()}
                        className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400 hover:border-rose-700 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Limpiar registro</span>
                      </button>
                    )}
                  </div>

                  {filteredEntries.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-800 py-10 text-center">
                      <CheckCircle2 className="h-7 w-7 text-emerald-500/80" />
                      <p className="mt-2 text-xs font-medium text-zinc-200">
                        Sin eventos en esta categoría
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        Todo está funcionando correctamente por ahora.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredEntries.map((entry: DiagnosticEntry) => {
                        const expanded = expandedId === entry.id;
                        return (
                          <div
                            key={entry.id}
                            className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2"
                          >
                            <button
                              type="button"
                              onClick={() => setExpandedId(expanded ? null : entry.id)}
                              className="flex w-full items-start justify-between gap-2 text-left"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded border px-1.5 py-0.2 text-[9px] font-semibold uppercase ${levelBadge(entry.level)}`}
                                  >
                                    {entry.level}
                                  </span>
                                  <span className="rounded bg-zinc-800 px-1.5 py-0.2 font-mono text-[9px] text-zinc-300">
                                    {entry.source}
                                  </span>
                                  <span className="font-mono text-[9px] text-zinc-500">
                                    {new Date(entry.timestamp).toLocaleTimeString()}
                                  </span>
                                  {entry.count > 1 && (
                                    <span className="rounded-full bg-zinc-800 px-1.5 text-[9px] font-semibold text-zinc-300">
                                      ×{entry.count}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 break-words font-mono text-[11px] text-zinc-200">
                                  {entry.message}
                                </div>
                              </div>
                            </button>

                            {expanded && (entry.details || entry.stack) && (
                              <div className="mt-2 space-y-1.5 border-t border-zinc-800 pt-2 font-mono text-[10px]">
                                {entry.details && (
                                  <div className="break-words text-zinc-300">{entry.details}</div>
                                )}
                                {entry.stack && (
                                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-zinc-950 p-2 text-zinc-400">
                                    {entry.stack}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
