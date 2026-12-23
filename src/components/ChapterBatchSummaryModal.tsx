import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Eye,
  FileWarning,
  Layers,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ChapterBatchRunSummary } from '../core/engine/chapter-batch-ocr';

interface ChapterBatchSummaryModalProps {
  summary: ChapterBatchRunSummary | null;
  isBatchRunning: boolean;
  onClose: () => void;
  onSelectPage: (pageIndex: number) => void;
  onRetryFailed: (pageIds?: string[]) => void;
  onCompletePartial: (pageIds?: string[]) => void;
  onRereadSinglePage: (pageId: string) => void;
}

export function ChapterBatchSummaryModal({
  summary,
  isBatchRunning,
  onClose,
  onSelectPage,
  onRetryFailed,
  onCompletePartial,
  onRereadSinglePage,
}: ChapterBatchSummaryModalProps) {
  if (!summary) return null;

  const hasAlerts =
    summary.failedPages.length > 0 ||
    summary.partialManualPages.length > 0 ||
    summary.zeroBubblePages.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Resumen de lectura del capítulo ({summary.totalPages} págs.)
            </h2>
            {summary.cancelled && (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                Cancelado
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Metrics row */}
        <div className="grid grid-cols-4 gap-2 border-b border-zinc-800/80 bg-zinc-900/40 px-4 py-2.5 text-center">
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 py-1.5">
            <div className="font-mono text-sm font-bold text-emerald-400">
              {summary.newlyReadCount}
            </div>
            <div className="text-[10px] text-zinc-400">Leídas ahora</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 py-1.5">
            <div className="font-mono text-sm font-bold text-zinc-300">
              {summary.skippedCount}
            </div>
            <div className="text-[10px] text-zinc-400">Omitidas</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 py-1.5">
            <div className="font-mono text-sm font-bold text-amber-300">
              {summary.partialManualPages.length}
            </div>
            <div className="text-[10px] text-zinc-400">Manuales parciales</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 py-1.5">
            <div className="font-mono text-sm font-bold text-rose-400">
              {summary.failedPages.length}
            </div>
            <div className="text-[10px] text-zinc-400">Fallidas</div>
          </div>
        </div>

        {/* Scrollable details */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {!hasAlerts && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                {summary.cancelled
                  ? 'Avance guardado página por página. Puedes pulsar "Leer capítulo" de nuevo para continuar donde lo dejaste.'
                  : 'Todas las páginas procesadas quedaron leídas y guardadas sin errores.'}
              </span>
            </div>
          )}

          {/* 1. Failed pages */}
          {summary.failedPages.length > 0 && (
            <div className="space-y-2 rounded-lg border border-rose-500/35 bg-rose-950/20 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  <span>Páginas fallidas ({summary.failedPages.length})</span>
                </div>
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={() => onRetryFailed()}
                  className="flex items-center gap-1 rounded-md border border-rose-500/50 bg-rose-600/25 px-2.5 py-1 text-[11px] font-medium text-rose-100 transition hover:bg-rose-600/40 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Reintentar fallidas ({summary.failedPages.length})</span>
                </button>
              </div>

              <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                {summary.failedPages.map((item) => (
                  <div
                    key={item.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-rose-900/60 bg-zinc-950/80 px-2.5 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(item.pageIndex);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left hover:underline"
                    >
                      <div className="truncate font-medium text-zinc-100">
                        Pág. {item.pageIndex + 1} · {item.fileName}
                      </div>
                      <div className="truncate text-[10px] text-rose-300/90">{item.error}</div>
                    </button>
                    <button
                      type="button"
                      disabled={isBatchRunning}
                      onClick={() => onRetryFailed([item.pageId])}
                      className="shrink-0 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      Reintentar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Pages with manual bubbles not yet auto-detected */}
          {summary.partialManualPages.length > 0 && (
            <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-950/20 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                  <Layers className="h-3.5 w-3.5 text-amber-400" />
                  <span>
                    Con globos manuales sin leer completas ({summary.partialManualPages.length})
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={() => onCompletePartial()}
                  className="flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-600/25 px-2.5 py-1 text-[11px] font-medium text-amber-100 transition hover:bg-amber-600/40 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Leer lo que falta ({summary.partialManualPages.length})</span>
                </button>
              </div>
              <p className="text-[11px] text-amber-200/80">
                Estas páginas ya tenían globos y no se dieron por leídas. Al leer lo que falta se
                añadirán solo globos nuevos sin tocar ni duplicar los existentes.
              </p>

              <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                {summary.partialManualPages.map((item) => (
                  <div
                    key={item.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-amber-900/50 bg-zinc-950/80 px-2.5 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(item.pageIndex);
                        onClose();
                      }}
                      className="min-w-0 flex-1 truncate text-left text-zinc-200 hover:underline"
                    >
                      Pág. {item.pageIndex + 1} · {item.fileName}{' '}
                      <span className="text-[10px] text-amber-300">
                        ({item.bubbleCount} {item.bubbleCount === 1 ? 'globo' : 'globos'})
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isBatchRunning}
                      onClick={() => onCompletePartial([item.pageId])}
                      className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      Leer lo que falta
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. Read pages with 0 detected bubbles */}
          {summary.zeroBubblePages.length > 0 && (
            <div className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-950/15 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-200">
                <FileWarning className="h-3.5 w-3.5 text-sky-400" />
                <span>Leídas con 0 globos ({summary.zeroBubblePages.length})</span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Revísalas por si son ilustraciones sin texto o si faltó detectar algún diálogo.
              </p>

              <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                {summary.zeroBubblePages.map((item) => (
                  <div
                    key={item.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/80 px-2.5 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(item.pageIndex);
                        onClose();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left text-zinc-200 hover:underline"
                    >
                      <Eye className="h-3 w-3 shrink-0 text-zinc-500" />
                      <span className="truncate">
                        Pág. {item.pageIndex + 1} · {item.fileName}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isBatchRunning}
                      onClick={() => onRereadSinglePage(item.pageId)}
                      className="shrink-0 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
                    >
                      Volver a leer
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-zinc-800 px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
