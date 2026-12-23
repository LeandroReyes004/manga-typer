import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileText,
  Lock,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  analyzeAiTranslationImport,
  parseAiTranslationResponse,
  type AiImportAnalysis,
  type DuplicateHandlingStrategy,
} from '../core/engine/ai-script-package';
import type { MangaBubble, ProjectProfile } from '../core/types/project-profile';
import type { ChapterPage } from '../services/project-session-storage';

export interface AiImportOverflowItem {
  pageIndex: number;
  pageNumber: number;
  fileName: string;
  bubbleId: string;
  bubbleNumber: number;
  code?: string;
  fontSize: number;
  translatedText: string;
}

export interface AiImportAppliedSummary {
  appliedCount: number;
  skippedLockedCount: number;
  skippedExistingCount: number;
  remainingPendingCount: number;
  overflowBubbles: AiImportOverflowItem[];
}

interface AiImportResponseModalProps {
  open: boolean;
  pages: ChapterPage[];
  profile: ProjectProfile;
  onClose: () => void;
  onApplyImport: (analysis: AiImportAnalysis) => AiImportAppliedSummary;
  onUndoLastImport: () => void;
  hasUndoAvailable: boolean;
  onExportOnlyPending: () => void;
  onJumpToBubble: (pageIndex: number, bubbleId: string) => void;
}

type PreviewTab = 'candidates' | 'same' | 'missing' | 'extra' | 'empty' | 'duplicates';

export function AiImportResponseModal({
  open,
  pages,
  profile,
  onClose,
  onApplyImport,
  onUndoLastImport,
  hasUndoAvailable,
  onExportOnlyPending,
  onJumpToBubble,
}: AiImportResponseModalProps) {
  const [rawText, setRawText] = useState('');
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateHandlingStrategy>('skip');
  const [activeTab, setActiveTab] = useState<PreviewTab>('candidates');
  const [appliedSummary, setAppliedSummary] = useState<AiImportAppliedSummary | null>(null);

  const isBubbleLocked = useMemo(() => {
    const lockedLayerIdsByPage = pages.map((p) => {
      const set = new Set<string>();
      for (const layer of p.layers) {
        if (layer.locked) set.add(layer.id);
      }
      const defaultTypeset = p.layers.find((l) => l.kind === 'typesetting');
      return { set, defaultTypesetLocked: Boolean(defaultTypeset?.locked) };
    });

    return (pageIndex: number, bubble: MangaBubble): boolean => {
      const info = lockedLayerIdsByPage[pageIndex];
      if (!info) return Boolean(bubble.locked);
      if (bubble.locked) return true;
      if (bubble.layerId && info.set.has(bubble.layerId)) return true;
      if (!bubble.layerId && info.defaultTypesetLocked) return true;
      return false;
    };
  }, [pages]);

  const parsed = useMemo(
    () => (rawText.trim() ? parseAiTranslationResponse(rawText, profile) : null),
    [rawText, profile],
  );

  const analysis = useMemo(() => {
    if (!parsed) return null;
    return analyzeAiTranslationImport(pages, parsed, {
      overwriteExisting,
      duplicateStrategy,
      isBubbleLocked,
    });
  }, [pages, parsed, overwriteExisting, duplicateStrategy, isBubbleLocked]);

  if (!open) return null;

  const handleLoadFile = async (file: File) => {
    const content = await file.text();
    setRawText(content);
    setAppliedSummary(null);
    setActiveTab('candidates');
  };

  const handleApply = () => {
    if (!analysis || analysis.willApplyCount === 0) return;
    const summary = onApplyImport(analysis);
    setAppliedSummary(summary);
  };

  const handleClose = () => {
    setAppliedSummary(null);
    onClose();
  };

  const sameAsSourceRows = analysis?.candidates.filter((c) => c.sameAsSource && c.willApply) ?? [];
  const missingPendingCount =
    analysis?.missing.filter((m) => !m.hasExistingTranslation).length ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <ClipboardPaste className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Importar respuesta de la IA por código [MT-XXXXXX] ({pages.length}{' '}
              {pages.length === 1 ? 'pág.' : 'págs.'})
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Post-Apply Result View */}
        {appliedSummary ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/25 p-3 text-xs text-emerald-100">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    Se aplicaron {appliedSummary.appliedCount} traducciones sin mover ni cambiar el
                    tamaño de los globos.
                  </div>
                  <div className="text-[11px] text-emerald-200/80">
                    {appliedSummary.skippedExistingCount > 0 && (
                      <span>{appliedSummary.skippedExistingCount} ya traducidos conservados · </span>
                    )}
                    {appliedSummary.skippedLockedCount > 0 && (
                      <span>{appliedSummary.skippedLockedCount} bloqueados protegidos · </span>
                    )}
                    <span>
                      Pendientes restantes en el capítulo: {appliedSummary.remainingPendingCount}
                    </span>
                  </div>
                </div>
              </div>

              {/* Overflowing bubbles report */}
              {appliedSummary.overflowBubbles.length > 0 ? (
                <div className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-950/20 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200">
                    <AlertTriangle className="h-4 w-4 text-rose-400" />
                    <span>
                      Globos donde el texto no cabe ({appliedSummary.overflowBubbles.length})
                    </span>
                  </div>
                  <p className="text-[11px] text-rose-200/80">
                    Haz clic en cualquiera para saltar directo a ese globo y acortar la frase o
                    ajustar la caja.
                  </p>
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {appliedSummary.overflowBubbles.map((ov) => (
                      <div
                        key={`${ov.pageIndex}-${ov.bubbleId}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-rose-900/60 bg-zinc-950/85 px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[11px] font-medium text-zinc-200">
                            <span>
                              Pág. {ov.pageNumber} ({ov.fileName}) · #{ov.bubbleNumber}
                            </span>
                            {ov.code && (
                              <span className="font-mono text-[10px] text-indigo-300">
                                [{ov.code}]
                              </span>
                            )}
                            <span className="rounded bg-rose-500/20 px-1 font-mono text-[10px] text-rose-300">
                              {ov.fontSize}px
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                            {ov.translatedText}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToBubble(ov.pageIndex, ov.bubbleId);
                            handleClose();
                          }}
                          className="shrink-0 rounded border border-rose-500/50 bg-rose-600/20 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-600/35"
                        >
                          Ir al globo
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 text-xs text-zinc-300">
                  Todos los globos aplicados caben correctamente en sus cajas (0 desbordes).
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 px-4 py-3">
              <div className="flex items-center gap-2">
                {hasUndoAvailable && (
                  <button
                    type="button"
                    onClick={() => {
                      onUndoLastImport();
                      setAppliedSummary(null);
                    }}
                    className="flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span>Deshacer importación</span>
                  </button>
                )}
                {appliedSummary.remainingPendingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onExportOnlyPending();
                    }}
                    className="flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 py-1.5 text-xs font-medium text-teal-200 hover:bg-teal-500/25"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      Exportar solo pendientes ({appliedSummary.remainingPendingCount})
                    </span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleClose}
                className="rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Listo
              </button>
            </div>
          </div>
        ) : (
          /* Input & Pre-Apply Preview Stage */
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
              {/* Paste / Upload Controls */}
              <div className="shrink-0 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-300">
                    Pega la respuesta de la IA o carga un archivo (.txt / .md)
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800">
                      <Upload className="h-3.5 w-3.5 text-indigo-400" />
                      <span>Cargar .txt / .md</span>
                      <input
                        type="file"
                        accept=".txt,.md,text/plain,text/markdown"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleLoadFile(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {rawText && (
                      <button
                        type="button"
                        onClick={() => setRawText('')}
                        className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={5}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={'[MT-7K4P9Q] ¡Te estaba esperando!\n[MT-3N8W2V] No puede ser...'}
                  className="w-full resize-none rounded-lg border border-zinc-800 bg-zinc-900/90 p-2.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
                />
              </div>

              {/* Analysis Preview */}
              {analysis && (
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
                  {/* Safety Options Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex cursor-pointer items-center gap-1.5 text-zinc-200">
                        <input
                          type="checkbox"
                          checked={overwriteExisting}
                          onChange={(e) => setOverwriteExisting(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        <span>Sobrescribir globos que ya tienen traducción</span>
                      </label>
                      <span className="flex items-center gap-1 text-zinc-500">
                        <Lock className="h-3 w-3 text-amber-400" />
                        <span>Globos bloqueados nunca se modifican</span>
                      </span>
                    </div>

                    {analysis.duplicates.length > 0 && (
                      <label className="flex items-center gap-1.5 text-amber-200">
                        <span>Repetidos:</span>
                        <select
                          value={duplicateStrategy}
                          onChange={(e) =>
                            setDuplicateStrategy(e.target.value as DuplicateHandlingStrategy)
                          }
                          className="rounded border border-amber-500/40 bg-zinc-950 px-1.5 py-0.5 text-[11px] text-amber-100 outline-none"
                        >
                          <option value="skip">Omitir repetidos (seguro)</option>
                          <option value="use-last">Usar última aparición</option>
                        </select>
                      </label>
                    )}
                  </div>

                  {/* Diagnostic Counter Tabs */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setActiveTab('candidates')}
                      className={`rounded-md border px-2.5 py-1 font-medium transition ${
                        activeTab === 'candidates'
                          ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-100'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      Vista previa ({analysis.willApplyCount} a aplicar / {analysis.candidates.length})
                    </button>

                    {analysis.sameAsSourceCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('same')}
                        className={`flex items-center gap-1 rounded-md border px-2.5 py-1 font-medium transition ${
                          activeTab === 'same'
                            ? 'border-amber-500/70 bg-amber-500/25 text-amber-100'
                            : 'border-amber-500/40 bg-amber-950/30 text-amber-300 hover:bg-amber-950/50'
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3" />
                        <span>Igual al original ({analysis.sameAsSourceCount})</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setActiveTab('missing')}
                      className={`rounded-md border px-2.5 py-1 font-medium transition ${
                        activeTab === 'missing'
                          ? 'border-sky-500/60 bg-sky-500/20 text-sky-100'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Faltantes ({analysis.missing.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('extra')}
                      className={`rounded-md border px-2.5 py-1 font-medium transition ${
                        activeTab === 'extra'
                          ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                          : analysis.extra.length > 0
                            ? 'border-rose-500/35 bg-rose-950/20 text-rose-300'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      Sobrantes ({analysis.extra.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('empty')}
                      className={`rounded-md border px-2.5 py-1 font-medium transition ${
                        activeTab === 'empty'
                          ? 'border-amber-500/60 bg-amber-500/20 text-amber-100'
                          : analysis.empty.length > 0
                            ? 'border-amber-500/35 bg-amber-950/20 text-amber-300'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      Vacíos ({analysis.empty.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('duplicates')}
                      className={`rounded-md border px-2.5 py-1 font-medium transition ${
                        activeTab === 'duplicates'
                          ? 'border-amber-500/60 bg-amber-500/20 text-amber-100'
                          : analysis.duplicates.length > 0
                            ? 'border-amber-500/35 bg-amber-950/20 text-amber-300'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      Repetidos ({analysis.duplicates.length})
                    </button>
                  </div>

                  {/* Scrollable Preview Content */}
                  <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/30 p-2.5">
                    {(activeTab === 'candidates' || activeTab === 'same') && (
                      <>
                        {(activeTab === 'same' ? sameAsSourceRows : analysis.candidates).length ===
                        0 ? (
                          <div className="py-6 text-center text-xs text-zinc-500">
                            {activeTab === 'same'
                              ? 'Ninguna traducción coincide literalmente con el texto original.'
                              : 'No se detectaron códigos [MT-XXXXXX] que coincidan con el capítulo abierto.'}
                          </div>
                        ) : (
                          (activeTab === 'same' ? sameAsSourceRows : analysis.candidates).map(
                            (row) => (
                              <div
                                key={`${row.pageId}-${row.bubbleId}`}
                                className={`rounded-md border p-2 text-xs ${
                                  !row.willApply
                                    ? 'border-zinc-800/80 bg-zinc-950/40 opacity-65'
                                    : row.sameAsSource
                                      ? 'border-amber-500/45 bg-amber-950/15'
                                      : 'border-zinc-800 bg-zinc-950/80'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onJumpToBubble(row.pageIndex, row.bubbleId);
                                      handleClose();
                                    }}
                                    className="font-mono font-semibold text-indigo-300 hover:underline"
                                  >
                                    Pág. {row.pageNumber} ({row.fileName}) · #{row.bubbleNumber} · [
                                    {row.code}]
                                  </button>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {row.sameAsSource && row.willApply && (
                                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-medium text-amber-300">
                                        Igual al original
                                      </span>
                                    )}
                                    {row.skipReason === 'locked' && (
                                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                                        Omitido · Bloqueado
                                      </span>
                                    )}
                                    {row.skipReason === 'existing-translation' && (
                                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                                        Omitido · Ya traducido
                                      </span>
                                    )}
                                    {row.skipReason === 'duplicate' && (
                                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                                        Omitido · Código repetido
                                      </span>
                                    )}
                                    {row.skipReason === 'empty' && (
                                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">
                                        Omitido · Vacío
                                      </span>
                                    )}
                                    {row.willApply && (
                                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-medium text-emerald-300">
                                        Aplicar
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                  <div className="rounded bg-zinc-900/80 px-2 py-1">
                                    <div className="text-[9px] font-semibold tracking-wider text-zinc-500 uppercase">
                                      Original (OCR)
                                    </div>
                                    <div className="mt-0.5 whitespace-pre-wrap text-[11px] text-zinc-400">
                                      {row.sourceText || '(vacío)'}
                                    </div>
                                  </div>
                                  <div className="rounded bg-zinc-900/80 px-2 py-1">
                                    <div className="text-[9px] font-semibold tracking-wider text-indigo-400 uppercase">
                                      Traducción a aplicar
                                    </div>
                                    <div className="mt-0.5 whitespace-pre-wrap text-[11px] text-zinc-100">
                                      {row.newTranslatedText || '(vacío)'}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ),
                          )
                        )}
                      </>
                    )}

                    {activeTab === 'missing' && (
                      <>
                        {analysis.missing.length === 0 ? (
                          <div className="py-6 text-center text-xs text-emerald-300">
                            No falta ningún globo con texto del capítulo.
                          </div>
                        ) : (
                          analysis.missing.map((m) => (
                            <div
                              key={`${m.pageId}-${m.bubbleId}`}
                              className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/75 px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className="font-mono text-sky-300">[{m.code}]</span>
                                  <span className="text-zinc-300">
                                    Pág. {m.pageNumber} ({m.fileName}) · #{m.bubbleNumber}
                                  </span>
                                  {m.hasExistingTranslation && (
                                    <span className="rounded bg-emerald-500/15 px-1 text-[9px] text-emerald-300">
                                      Ya traducido
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[11px] text-zinc-400">
                                  {m.sourceText}
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </>
                    )}

                    {activeTab === 'extra' && (
                      <>
                        {analysis.extra.length === 0 ? (
                          <div className="py-6 text-center text-xs text-zinc-500">
                            No hay códigos sobrantes o desconocidos.
                          </div>
                        ) : (
                          analysis.extra.map((e, i) => (
                            <div
                              key={`${e.code}-${i}`}
                              className="rounded border border-rose-900/60 bg-rose-950/20 px-2.5 py-1.5 text-xs"
                            >
                              <span className="font-mono text-rose-300">[{e.code}]</span>{' '}
                              <span className="text-[10px] text-zinc-400">
                                (línea {e.lineNumber} · no existe en el capítulo)
                              </span>
                              <div className="mt-0.5 text-[11px] text-zinc-300">
                                {e.text || '(vacío)'}
                              </div>
                            </div>
                          ))
                        )}
                      </>
                    )}

                    {activeTab === 'empty' && (
                      <>
                        {analysis.empty.length === 0 ? (
                          <div className="py-6 text-center text-xs text-zinc-500">
                            No hay códigos con traducción vacía.
                          </div>
                        ) : (
                          analysis.empty.map((e, i) => (
                            <div
                              key={`${e.code}-${i}`}
                              className="rounded border border-amber-900/50 bg-amber-950/15 px-2.5 py-1.5 text-xs"
                            >
                              <span className="font-mono text-amber-300">[{e.code}]</span>{' '}
                              <span className="text-[11px] text-zinc-400">
                                (línea {e.lineNumber} · sin texto, se omitirá)
                              </span>
                            </div>
                          ))
                        )}
                      </>
                    )}

                    {activeTab === 'duplicates' && (
                      <>
                        {analysis.duplicates.length === 0 ? (
                          <div className="py-6 text-center text-xs text-zinc-500">
                            No hay códigos repetidos en la respuesta.
                          </div>
                        ) : (
                          analysis.duplicates.map((dup) => (
                            <div
                              key={dup.code}
                              className="space-y-1 rounded border border-amber-500/40 bg-amber-950/15 p-2 text-xs"
                            >
                              <div className="font-mono font-semibold text-amber-300">
                                [{dup.code}] ({dup.occurrences.length} apariciones)
                              </div>
                              {dup.occurrences.map((occ, idx) => (
                                <div
                                  key={idx}
                                  className="rounded bg-zinc-950/80 px-2 py-1 text-[11px] text-zinc-300"
                                >
                                  <span className="text-zinc-500">Línea {occ.lineNumber}:</span>{' '}
                                  {occ.text || '(vacío)'}
                                </div>
                              ))}
                            </div>
                          ))
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {!analysis && (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                  <FileText className="mb-2 h-6 w-6 text-zinc-700" />
                  <p className="max-w-md">
                    Pega arriba la respuesta de cualquier IA o carga un archivo{' '}
                    <code>.txt</code>. Verás original y traducción de cada globo, faltantes,
                    sobrantes, vacíos y repetidos antes de aplicar cambios.
                  </p>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 px-4 py-3">
              <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                {analysis && missingPendingCount > 0 && (
                  <button
                    type="button"
                    onClick={onExportOnlyPending}
                    className="flex items-center gap-1 rounded border border-teal-500/40 bg-teal-500/10 px-2.5 py-1 text-[11px] font-medium text-teal-200 hover:bg-teal-500/20"
                  >
                    <Download className="h-3 w-3" />
                    <span>Exportar pendientes ({missingPendingCount})</span>
                  </button>
                )}
                {hasUndoAvailable && (
                  <button
                    type="button"
                    onClick={onUndoLastImport}
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                  >
                    <Undo2 className="h-3 w-3" />
                    <span>Deshacer importación previa</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!analysis || analysis.willApplyCount === 0}
                  onClick={handleApply}
                  className="rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Aplicar traducciones ({analysis?.willApplyCount ?? 0})
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
