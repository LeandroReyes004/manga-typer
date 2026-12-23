import {
  AlertTriangle,
  Archive,
  Eraser,
  ExternalLink,
  FileDown,
  Languages,
  X,
} from 'lucide-react';
import type { ZipPreExportAuditReport } from '../core/engine/chapter-batch-clean';

interface ZipPreExportWarningModalProps {
  audit: ZipPreExportAuditReport | null;
  onClose: () => void;
  onSelectPage: (pageIndex: number) => void;
  onCleanPending: () => void;
  onExportPendingForAi: () => void;
  onExportZipAnyway: () => void;
}

export function ZipPreExportWarningModal({
  audit,
  onClose,
  onSelectPage,
  onCleanPending,
  onExportPendingForAi,
  onExportZipAnyway,
}: ZipPreExportWarningModalProps) {
  if (!audit) return null;

  const hasUncleaned = audit.uncleanedPages.length > 0;
  const hasLegacyReview = audit.legacyReviewPages.length > 0;
  const hasUntranslated = audit.untranslatedPages.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-amber-500/45 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 rounded-lg bg-amber-500/15 p-1.5 text-amber-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-amber-200">
                Revisión antes de exportar ZIP ({audit.totalPages}{' '}
                {audit.totalPages === 1 ? 'página' : 'páginas'})
              </h3>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Se detectaron pendientes que podrían dejar texto original visible o globos vacíos en
                las imágenes finales.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar aviso previo a ZIP"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs text-zinc-300">
          {/* Summary Counters */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div
              className={`rounded-lg border p-2.5 ${
                hasUncleaned
                  ? 'border-orange-500/35 bg-orange-950/25'
                  : 'border-zinc-800 bg-zinc-900/50'
              }`}
            >
              <div className="text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
                Globos sin limpiar
              </div>
              <div className="mt-0.5 font-mono text-xl font-bold text-orange-200">
                {audit.totalUncleanedBubbles}
              </div>
              <div className="text-[10px] text-zinc-400">
                en {audit.uncleanedPages.length}{' '}
                {audit.uncleanedPages.length === 1 ? 'página' : 'páginas'}
              </div>
            </div>

            <div
              className={`rounded-lg border p-2.5 ${
                hasUntranslated
                  ? 'border-rose-500/35 bg-rose-950/25'
                  : 'border-zinc-800 bg-zinc-900/50'
              }`}
            >
              <div className="text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
                Globos sin traducción
              </div>
              <div className="mt-0.5 font-mono text-xl font-bold text-rose-200">
                {audit.totalUntranslatedBubbles}
              </div>
              <div className="text-[10px] text-zinc-400">
                en {audit.untranslatedPages.length}{' '}
                {audit.untranslatedPages.length === 1 ? 'página' : 'páginas'}
                {audit.totalBlankSourceBubbles > 0
                  ? ` (${audit.totalBlankSourceBubbles} vacíos)`
                  : ''}
              </div>
            </div>

            <div
              className={`rounded-lg border p-2.5 ${
                hasLegacyReview
                  ? 'border-amber-500/35 bg-amber-950/25'
                  : 'border-zinc-800 bg-zinc-900/50'
              }`}
            >
              <div className="text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
                Antiguas por revisar
              </div>
              <div className="mt-0.5 font-mono text-xl font-bold text-amber-200">
                {audit.legacyReviewPages.length}
              </div>
              <div className="text-[10px] text-zinc-400">sin registro por globo</div>
            </div>
          </div>

          {/* Uncleaned pages list */}
          {hasUncleaned && (
            <section className="space-y-1.5 rounded-lg border border-orange-500/30 bg-orange-950/15 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-orange-200">
                <Eraser className="h-3.5 w-3.5 text-orange-400" />
                <span>
                  Páginas con globos sin limpiar ({audit.uncleanedPages.length})
                </span>
              </div>
              <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                {audit.uncleanedPages.map((p) => (
                  <div
                    key={p.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-orange-500/20 bg-zinc-950/70 px-2.5 py-1"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-medium text-zinc-100">
                        Pág. {p.pageNumber} · {p.fileName}
                      </span>
                      <span className="ml-2 text-[11px] text-orange-300">
                        {p.uncleanedBubbleCount} de {p.totalEligibleBubbles} sin limpiar
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(p.pageIndex);
                        onClose();
                      }}
                      className="flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Ir</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Untranslated / empty bubbles list */}
          {hasUntranslated && (
            <section className="space-y-1.5 rounded-lg border border-rose-500/30 bg-rose-950/15 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-rose-200">
                <Languages className="h-3.5 w-3.5 text-rose-400" />
                <span>
                  Páginas con globos sin traducción ({audit.untranslatedPages.length})
                </span>
              </div>
              <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                {audit.untranslatedPages.map((p) => (
                  <div
                    key={p.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-rose-500/20 bg-zinc-950/70 px-2.5 py-1"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-medium text-zinc-100">
                        Pág. {p.pageNumber} · {p.fileName}
                      </span>
                      <span className="ml-2 text-[11px] text-rose-300">
                        {p.untranslatedBubbleCount} sin traducir
                        {p.blankSourceCount > 0 ? ` (${p.blankSourceCount} vacíos)` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(p.pageIndex);
                        onClose();
                      }}
                      className="flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Ir</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Legacy "por revisar" pages list */}
          {hasLegacyReview && (
            <section className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-950/15 p-3">
              <div className="font-semibold text-amber-200">
                Páginas antiguas por revisar ({audit.legacyReviewPages.length})
              </div>
              <p className="text-[11px] text-zinc-400">
                Tienen una imagen limpia guardada de una versión anterior, sin registro de qué
                globos se limpiaron.
              </p>
              <div className="max-h-28 space-y-1 overflow-y-auto pr-1">
                {audit.legacyReviewPages.map((p) => (
                  <div
                    key={p.pageId}
                    className="flex items-center justify-between gap-2 rounded border border-amber-500/20 bg-zinc-950/70 px-2.5 py-1"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-medium text-zinc-100">
                        Pág. {p.pageNumber} · {p.fileName}
                      </span>
                      <span className="ml-2 text-[11px] text-amber-300">
                        ({p.bubbleCount} globos)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(p.pageIndex);
                        onClose();
                      }}
                      className="flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Ir</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
          >
            Cancelar
          </button>

          {hasUntranslated && (
            <button
              type="button"
              onClick={onExportPendingForAi}
              className="flex items-center gap-1.5 rounded-md border border-indigo-500/45 bg-indigo-600/20 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-600/35"
            >
              <FileDown className="h-3.5 w-3.5" />
              <span>Exportar para IA (solo pendientes)</span>
            </button>
          )}

          {hasUncleaned && (
            <button
              type="button"
              onClick={onCleanPending}
              className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              <Eraser className="h-3.5 w-3.5" />
              <span>Limpiar pendientes</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExportZipAnyway}
            className="flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-500"
          >
            <Archive className="h-3.5 w-3.5" />
            <span>Exportar ZIP de todos modos</span>
          </button>
        </div>
      </div>
    </div>
  );
}
