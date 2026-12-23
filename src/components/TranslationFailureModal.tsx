import { AlertTriangle, FileDown, KeyRound, X } from 'lucide-react';
import type { TranslationFailureReport } from '../core/engine/translation-failure-report';

interface TranslationFailureModalProps {
  report: TranslationFailureReport | null;
  onClose: () => void;
  onExportOnlyPending: () => void;
  onOpenAiSettings: () => void;
}

export function TranslationFailureModal({
  report,
  onClose,
  onExportOnlyPending,
  onOpenAiSettings,
}: TranslationFailureModalProps) {
  if (!report) return null;

  const badgeText =
    report.category === 'missing_key'
      ? 'Sin API Key'
      : report.category === 'invalid_key'
        ? 'API Key inválida'
        : report.category === 'quota_exceeded'
          ? 'Cuota agotada (429)'
          : report.category === 'timeout_or_network'
            ? 'Error de red / timeout'
            : report.category === 'partial_response'
              ? 'Respuesta incompleta'
              : 'Error de API';

  const hasPendingToExport =
    report.chapterUntranslatedCount > 0 || report.pageUntranslatedCount > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-rose-500/40 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 rounded-lg bg-rose-500/15 p-1.5 text-rose-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-zinc-100">{report.title}</h3>
                <span className="rounded bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300 ring-1 ring-rose-500/30">
                  {badgeText}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400">{report.operationLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar aviso"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs text-zinc-300">
          {/* Counts Summary */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 p-3">
              <div className="text-[10px] font-medium tracking-wide text-amber-300/90 uppercase">
                Sin traducir (esta página)
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-bold text-amber-200">
                  {report.targetedUntranslatedCount ?? report.pageUntranslatedCount}
                </span>
                <span className="text-[11px] text-amber-200/80">
                  {(report.targetedUntranslatedCount ?? report.pageUntranslatedCount) === 1
                    ? 'globo'
                    : 'globos'}
                </span>
              </div>
              {report.pageTotalWithTextCount > 0 && (
                <div className="mt-0.5 text-[10px] text-zinc-400">
                  de {report.pageTotalWithTextCount} con texto OCR
                </div>
              )}
            </div>

            <div className="rounded-lg border border-indigo-500/35 bg-indigo-950/25 p-3">
              <div className="text-[10px] font-medium tracking-wide text-indigo-300/90 uppercase">
                Pendientes en el capítulo
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-bold text-indigo-200">
                  {report.chapterUntranslatedCount}
                </span>
                <span className="text-[11px] text-indigo-200/80">
                  {report.chapterUntranslatedCount === 1 ? 'globo' : 'globos'}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] text-zinc-400">
                en {report.chapterPagesWithPendingCount} de {report.totalPages}{' '}
                {report.totalPages === 1 ? 'página' : 'páginas'}
              </div>
            </div>
          </div>

          {report.preservedLocalWork && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-[11px] text-emerald-200">
              El OCR y la limpieza local que ya terminaron en esta página se conservaron sin
              perder cambios.
            </div>
          )}

          {/* Error detail */}
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
            <div className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
              Detalle del fallo
            </div>
            <p className="mt-1 break-words font-mono text-[11px] text-rose-200/95">
              {report.detail}
            </p>
            <p className="mt-2 text-[11px] text-zinc-400">{report.hint}</p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={onOpenAiSettings}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
          >
            <KeyRound className="h-3.5 w-3.5 text-zinc-400" />
            <span>Abrir Ajustes IA</span>
          </button>
          <button
            type="button"
            disabled={!hasPendingToExport}
            onClick={onExportOnlyPending}
            title="Exportar un archivo .txt solo con los globos sin traducir para pegarlo en cualquier IA sin API Key"
            className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FileDown className="h-3.5 w-3.5" />
            <span>Exportar para IA (solo pendientes)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
