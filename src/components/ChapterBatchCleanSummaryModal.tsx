import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { ChapterBatchCleanSummary } from '../core/engine/chapter-batch-clean';

interface ChapterBatchCleanSummaryModalProps {
  summary: ChapterBatchCleanSummary | null;
  isBusy: boolean;
  onClose: () => void;
  onSelectPage: (pageIndex: number) => void;
  onRetryFailed: (pageIds: string[]) => void;
  onMarkLegacyPageClean: (pageId: string) => void;
  onRecleanSinglePage: (pageId: string) => void;
}

export function ChapterBatchCleanSummaryModal({
  summary,
  isBusy,
  onClose,
  onSelectPage,
  onRetryFailed,
  onMarkLegacyPageClean,
  onRecleanSinglePage,
}: ChapterBatchCleanSummaryModalProps) {
  if (!summary) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {summary.cancelled
                  ? 'Limpieza del capítulo pausada'
                  : 'Resumen de limpieza del capítulo'}
              </h3>
              <p className="text-[11px] text-zinc-400">
                {summary.totalPages} {summary.totalPages === 1 ? 'página' : 'páginas'} ·{' '}
                {summary.newlyCleanedPagesCount} limpiada(s) ({summary.newlyCleanedBubblesCount}{' '}
                globos) · {summary.skippedCount} omitida(s)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar resumen de limpieza"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {summary.cancelled && (
            <div className="rounded-lg border border-sky-500/35 bg-sky-950/25 px-3 py-2 text-sky-200">
              Se guardó el progreso hasta la última página completada. Al volver a pulsar{' '}
              <strong>Limpiar capítulo</strong> continuará solo con lo que falte, sin repetir lo ya
              limpiado.
            </div>
          )}

          {/* Failed Pages */}
          {summary.failedPages.length > 0 && (
            <section className="space-y-2 rounded-lg border border-rose-500/35 bg-rose-950/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  <span>Páginas fallidas ({summary.failedPages.length})</span>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onRetryFailed(summary.failedPages.map((p) => p.pageId))}
                  className="flex items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reintentar fallidas</span>
                </button>
              </div>
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {summary.failedPages.map((item) => (
                  <div
                    key={item.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-rose-500/20 bg-zinc-950/70 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-zinc-100">
                        Pág. {item.pageIndex + 1} · {item.fileName}
                      </div>
                      <div className="truncate text-[11px] text-rose-300/90">{item.error}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(item.pageIndex);
                        onClose();
                      }}
                      className="flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Ir</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Legacy Projects ("Por revisar") */}
          {summary.reviewPages.length > 0 && (
            <section className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-950/20 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                <span>Páginas antiguas por revisar ({summary.reviewPages.length})</span>
              </div>
              <p className="text-[11px] text-zinc-300">
                Estas páginas ya tenían una imagen limpia de una versión anterior sin registro por
                globo. No se sobrescribieron automáticamente para proteger tu trabajo: revísalas y
                elige si marcarlas limpias o volver a limpiarlas (tus trazos de pincel y clonar no
                se borran).
              </p>
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {summary.reviewPages.map((item) => (
                  <div
                    key={item.pageId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/20 bg-zinc-950/70 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-zinc-100">
                        Pág. {item.pageIndex + 1} · {item.fileName}
                      </span>
                      <span className="ml-2 text-[11px] text-zinc-400">
                        ({item.bubbleCount} {item.bubbleCount === 1 ? 'globo' : 'globos'})
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPage(item.pageIndex);
                          onClose();
                        }}
                        className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                      >
                        Ir
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onMarkLegacyPageClean(item.pageId)}
                        className="rounded border border-emerald-500/40 bg-emerald-600/20 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-600/35 disabled:opacity-50"
                      >
                        Marcar limpia
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRecleanSinglePage(item.pageId)}
                        className="rounded border border-amber-500/40 bg-amber-600/20 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-600/35 disabled:opacity-50"
                      >
                        Volver a limpiar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Unsafe-mask skipped pages */}
          {summary.skippedUnsafePages.length > 0 && (
            <section className="space-y-2 rounded-lg border border-orange-500/35 bg-orange-950/20 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-orange-200">
                <ShieldAlert className="h-3.5 w-3.5 text-orange-400" />
                <span>
                  Páginas con globos omitidos por máscara insegura (
                  {summary.skippedUnsafePages.length})
                </span>
              </div>
              <p className="text-[11px] text-zinc-300">
                Estos globos se omitieron para no dañar marcos o fondos complejos. Puedes revisarlos
                y limpiarlos o retocarlos con Pincel/Clonar.
              </p>
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {summary.skippedUnsafePages.map((item) => (
                  <div
                    key={item.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-orange-500/20 bg-zinc-950/70 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-zinc-100">
                        Pág. {item.pageIndex + 1} · {item.fileName}
                      </span>
                      <span className="ml-2 text-[11px] text-orange-300">
                        {item.skippedUnsafeCount} globo(s) omitido(s)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(item.pageIndex);
                        onClose();
                      }}
                      className="flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Ir</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {summary.failedPages.length === 0 &&
            summary.reviewPages.length === 0 &&
            summary.skippedUnsafePages.length === 0 && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3 text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  Todas las páginas con globos del capítulo quedaron limpias sin errores.
                </span>
              </div>
            )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3">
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
