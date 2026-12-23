import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  BookOpenCheck,
  ChevronDown,
  Download,
  Eraser,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Hand,
  ImagePlus,
  Languages,
  Loader2,
  MousePointer2,
  Paintbrush,
  Pipette,
  Plus,
  Save,
  ScanEye,
  ScanText,
  Settings2,
  Share2,
  Sparkles,
  SquarePlus,
  Stamp,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { CanvasToolMode } from '../core/drivers/render-driver';
import type {
  BrushConfig,
  BrushMode,
  BubbleShape,
  ProjectProfile,
} from '../core/types/project-profile';
import type {
  AIPipelineMode,
  CloudApiProvider,
  HybridOcrEngine,
  PipelineProgressEvent,
  SourceLanguageOption,
  TargetLanguageOption,
} from '../services/ai-pipeline';

export type ScriptExportFormat = 'layout-json' | 'txt' | 'md' | 'csv';
export type ScriptExportScope = 'chapter' | 'page';

interface EditorToolbarProps {
  profiles: ProjectProfile[];
  activeProfile: ProjectProfile;
  onSelectProfile: (profileId: string) => void;
  onOpenNewProfileModal: () => void;
  sourceLang: SourceLanguageOption;
  targetLang: TargetLanguageOption;
  onChangeSourceLang: (lang: SourceLanguageOption) => void;
  onChangeTargetLang: (lang: TargetLanguageOption) => void;
  toolMode: CanvasToolMode;
  onChangeToolMode: (mode: CanvasToolMode) => void;
  autoOcrOnDraw: boolean;
  onToggleAutoOcrOnDraw: () => void;
  defaultDrawShape: BubbleShape;
  onChangeDefaultDrawShape: (shape: BubbleShape) => void;
  brushConfig: BrushConfig;
  brushStrokeCount: number;
  activeBrushLayerName: string;
  cloneSourcePoint: { x: number; y: number } | null;
  onChangeBrushConfig: (patch: Partial<BrushConfig>) => void;
  onUndoBrushStroke: () => void;
  onClearBrushStrokes: () => void;
  aiMode: AIPipelineMode;
  hybridOcrEngine: HybridOcrEngine;
  cloudProvider: CloudApiProvider;
  pipelineProgress: PipelineProgressEvent | null;
  isExportingZip: boolean;
  pageCount: number;
  onRunAutoDetect?: () => void;
  onRunAutoDetectChapter?: () => void;
  isBatchReadingChapter?: boolean;
  chapterUnreadSummaryCount?: number;
  onOpenBatchSummary?: () => void;
  onRunCleanChapter?: () => void;
  isBatchCleaningChapter?: boolean;
  chapterCleanReviewCount?: number;
  onOpenBatchCleanSummary?: () => void;
  onRunFullPipeline: () => void;
  onOpenAIConfig: () => void;
  onOpenShareTester: () => void;
  onUploadImages: (files: File[]) => void;
  onOpenDesktopPicker?: () => void;
  onLoadSamplePage: () => void;
  onExportPng: () => void;
  onExportChapterZip: () => void;
  onExportForAi: (onlyPending: boolean) => void;
  onOpenAiImportModal: () => void;
  onUndoLastAiImport?: () => void;
  onExportScript: (format: ScriptExportFormat, scope: ScriptExportScope) => void;
  onImportScript: (file: File) => void;
  onExportProject: () => void;
  onImportProject: (file: File) => void;
  sessionSavedAt: string | null;
}

const BRUSH_MODES: Array<{ mode: BrushMode; label: string; swatchClass: string }> = [
  { mode: 'white', label: 'Blanco', swatchClass: 'bg-white border-zinc-500' },
  { mode: 'black', label: 'Negro', swatchClass: 'bg-zinc-950 border-zinc-500' },
  {
    mode: 'screentone',
    label: 'Trama Screentone',
    swatchClass:
      'bg-zinc-100 border-zinc-500 [background-image:radial-gradient(#18181b_1px,transparent_1px)] [background-size:4px_4px]',
  },
];

const QUICK_SHAPES: Array<{ shape: BubbleShape; label: string }> = [
  { shape: 'ellipse', label: 'Elipse' },
  { shape: 'rectangle', label: 'Rectángulo' },
  { shape: 'spiky', label: 'Picos' },
  { shape: 'cloud', label: 'Nube' },
];

export function EditorToolbar({
  profiles,
  activeProfile,
  onSelectProfile,
  onOpenNewProfileModal,
  sourceLang,
  targetLang,
  onChangeSourceLang,
  onChangeTargetLang,
  toolMode,
  onChangeToolMode,
  autoOcrOnDraw,
  onToggleAutoOcrOnDraw,
  defaultDrawShape,
  onChangeDefaultDrawShape,
  brushConfig,
  brushStrokeCount,
  activeBrushLayerName,
  cloneSourcePoint,
  onChangeBrushConfig,
  onUndoBrushStroke,
  onClearBrushStrokes,
  aiMode,
  hybridOcrEngine,
  cloudProvider,
  pipelineProgress,
  isExportingZip,
  pageCount,
  onRunAutoDetect,
  onRunAutoDetectChapter,
  isBatchReadingChapter = false,
  chapterUnreadSummaryCount = 0,
  onOpenBatchSummary,
  onRunCleanChapter,
  isBatchCleaningChapter = false,
  chapterCleanReviewCount = 0,
  onOpenBatchCleanSummary,
  onRunFullPipeline,
  onOpenAIConfig,
  onOpenShareTester,
  onUploadImages,
  onOpenDesktopPicker,
  onLoadSamplePage,
  onExportPng,
  onExportChapterZip,
  onExportForAi,
  onOpenAiImportModal,
  onUndoLastAiImport,
  onExportScript,
  onImportScript,
  onExportProject,
  onImportProject,
  sessionSavedAt,
}: EditorToolbarProps) {
  const [scriptMenuOpen, setScriptMenuOpen] = useState(false);
  const scriptMenuRef = useRef<HTMLDivElement | null>(null);
  const isRunning = pipelineProgress !== null;

  useEffect(() => {
    if (!scriptMenuOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (scriptMenuRef.current && !scriptMenuRef.current.contains(e.target as Node)) {
        setScriptMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutsideClick);
    return () => window.removeEventListener('mousedown', onOutsideClick);
  }, [scriptMenuOpen]);

  const activeOcrLabel =
    aiMode === 'backend-server'
      ? 'FastAPI OCR'
      : hybridOcrEngine === 'rapidocr-native'
        ? 'RapidOCR Nativo'
        : hybridOcrEngine === 'gemini-vision-crops'
          ? cloudProvider === 'nvidia'
            ? 'NVIDIA Nemotron VL'
            : cloudProvider === 'gemini'
              ? 'Gemini Vision'
              : 'Vision (Auto)'
          : 'Tesseract Local';

  return (
    <div className="relative z-30 shrink-0 overflow-visible border-b border-zinc-800 bg-zinc-950/95">
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 overflow-visible px-3 py-1.5">
        {/* Brand + Profile Selector + Quick Language Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white shadow-sm shadow-indigo-950">
              <Wand2 className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <div className="text-xs font-semibold tracking-tight text-zinc-100">
                Manga Typer
              </div>
              <div className="text-[10px] text-zinc-500">typer-core · AI Studio</div>
            </div>
          </div>

          <div className="h-5 w-px bg-zinc-800" />

          <div className="flex items-center gap-1">
            <select
              value={activeProfile.id}
              onChange={(e) => onSelectProfile(e.target.value)}
              title="Seleccionar perfil tipográfico de serie"
              className="max-w-44 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs font-medium text-zinc-100 outline-none transition hover:border-zinc-700 focus:border-indigo-500"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.seriesTitle})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onOpenNewProfileModal}
              title="Crear o gestionar perfiles por serie, glosario y fuentes locales"
              className="flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-600/15 px-2 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-600/30"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Nuevo Perfil</span>
            </button>
          </div>

          {/* Quick Source -> Target Language Switcher */}
          <div
            title="Selector rápido de idiomas (sincronizado con Pipeline IA)"
            className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/90 px-2 py-0.5 text-[11px]"
          >
            <Languages className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
            <span className="hidden text-zinc-500 xl:inline">Idioma:</span>
            <select
              value={sourceLang}
              onChange={(e) => onChangeSourceLang(e.target.value as SourceLanguageOption)}
              aria-label="Idioma origen"
              className="cursor-pointer bg-transparent font-medium text-zinc-200 outline-none"
            >
              <option value="auto" className="bg-zinc-900">
                Auto
              </option>
              <option value="ja" className="bg-zinc-900">
                Japonés
              </option>
              <option value="ko" className="bg-zinc-900">
                Coreano
              </option>
              <option value="en" className="bg-zinc-900">
                Inglés
              </option>
            </select>
            <span className="text-zinc-500">→</span>
            <select
              value={targetLang}
              onChange={(e) => onChangeTargetLang(e.target.value as TargetLanguageOption)}
              aria-label="Idioma destino"
              className="cursor-pointer bg-transparent font-medium text-emerald-300 outline-none"
            >
              <option value="es-neutral" className="bg-zinc-900">
                Español
              </option>
              <option value="es-es" className="bg-zinc-900">
                Español (ES)
              </option>
              <option value="en" className="bg-zinc-900">
                Inglés
              </option>
            </select>
          </div>
        </div>

        {/* Right actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          {onRunAutoDetect && (
            <button
              type="button"
              disabled={isRunning || isBatchReadingChapter || isBatchCleaningChapter}
              onClick={onRunAutoDetect}
              title="Auto-detectar y leer solo la página actual con RapidOCR local (sin API key)"
              className="flex items-center gap-1.5 rounded-md border border-sky-500/45 bg-sky-500/15 px-2.5 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <ScanEye className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden lg:inline">Auto-Detectar</span>
            </button>
          )}

          {onRunAutoDetectChapter && (
            <button
              type="button"
              disabled={
                isRunning || isBatchReadingChapter || isBatchCleaningChapter || pageCount === 0
              }
              onClick={onRunAutoDetectChapter}
              title={`Detectar y leer todas las páginas pendientes del capítulo (${pageCount} págs., 1 por 1, sin API key)`}
              className="flex items-center gap-1.5 rounded-md border border-teal-500/45 bg-teal-500/15 px-2.5 py-1.5 text-xs font-semibold text-teal-200 transition hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isBatchReadingChapter ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-300" />
              ) : (
                <BookOpenCheck className="h-3.5 w-3.5 text-teal-400" />
              )}
              <span className="hidden xl:inline">Leer capítulo</span>
            </button>
          )}

          {onRunCleanChapter && (
            <button
              type="button"
              disabled={
                isRunning || isBatchReadingChapter || isBatchCleaningChapter || pageCount === 0
              }
              onClick={onRunCleanChapter}
              title={`Limpiar todos los globos pendientes del capítulo (${pageCount} págs., 1 por 1, sin repetir los ya limpiados ni borrar retoques)`}
              className="flex items-center gap-1.5 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isBatchCleaningChapter ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
              ) : (
                <Eraser className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span className="hidden xl:inline">Limpiar capítulo</span>
            </button>
          )}

          {onOpenBatchSummary && chapterUnreadSummaryCount > 0 && !isBatchReadingChapter && (
            <button
              type="button"
              onClick={onOpenBatchSummary}
              title="Ver resumen de páginas fallidas, manuales parciales o con 0 globos"
              className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
            >
              OCR ({chapterUnreadSummaryCount})
            </button>
          )}

          {onOpenBatchCleanSummary &&
            chapterCleanReviewCount > 0 &&
            !isBatchCleaningChapter && (
              <button
                type="button"
                onClick={onOpenBatchCleanSummary}
                title="Ver resumen de páginas con error de limpieza, antiguas por revisar o máscaras inseguras"
                className="rounded-md border border-orange-500/40 bg-orange-500/15 px-2 py-1.5 text-[11px] font-medium text-orange-200 transition hover:bg-orange-500/25"
              >
                Limpieza ({chapterCleanReviewCount})
              </button>
            )}

          <button
            type="button"
            disabled={isRunning}
            onClick={onRunFullPipeline}
            className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{isRunning ? `${pipelineProgress.percent}%` : 'Pipeline IA'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenAIConfig}
            title="Configurar modo IA (Gemini / NVIDIA NIM / Python / Demo) y glosario"
            className="relative flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-700 hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5" />
            {aiMode === 'browser-hybrid' && (
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
            )}
            {aiMode === 'backend-server' && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
          </button>

          <div className="mx-0.5 h-5 w-px bg-zinc-800" />

          {/* Multi-file batch upload (uses instant Node-backed picker on Desktop to avoid Windows freeze) */}
          {onOpenDesktopPicker ? (
            <button
              type="button"
              onClick={onOpenDesktopPicker}
              title="Subir una o múltiples páginas del capítulo (PNG, JPG, WebP)"
              className="flex cursor-pointer items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
            >
              <ImagePlus className="h-3.5 w-3.5 text-zinc-400" />
              <span className="hidden xl:inline">Subir</span>
            </button>
          ) : (
            <label
              title="Subir una o múltiples páginas del capítulo (PNG, JPG, WebP)"
              className="flex cursor-pointer items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
            >
              <ImagePlus className="h-3.5 w-3.5 text-zinc-400" />
              <span className="hidden xl:inline">Subir</span>
              <input
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp,.bmp"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) onUploadImages(files);
                  e.target.value = '';
                }}
              />
            </label>
          )}

          <button
            type="button"
            onClick={onLoadSamplePage}
            title="Restaurar página de ejemplo japonesa"
            className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-700 hover:text-white"
          >
            Demo
          </button>

          {/* Export / Import Translation Script Dropdown Menu */}
          <div ref={scriptMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setScriptMenuOpen((v) => !v)}
              title="Exportar o importar guion de traducción (TXT / MD / CSV Excel)"
              className="flex items-center gap-1 rounded-md border border-sky-700/40 bg-sky-950/30 px-2 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-900/40"
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Traducción</span>
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>

            {scriptMenuOpen && (
              <div className="absolute right-0 z-50 mt-1.5 w-76 rounded-lg border border-zinc-800 bg-zinc-950 p-1.5 shadow-2xl">
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-indigo-300 uppercase">
                  Traducción Externa sin API Key ({pageCount}{' '}
                  {pageCount === 1 ? 'pág.' : 'págs.'})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onExportForAi(false);
                    setScriptMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md border border-indigo-500/40 bg-indigo-950/35 px-2 py-1.5 text-left text-xs font-semibold text-indigo-100 hover:bg-indigo-900/45"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Exportar para IA (.txt) — Todo el capítulo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportForAi(true);
                    setScriptMenuOpen(false);
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-teal-400" />
                  <span>Exportar para IA (.txt) — Solo pendientes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenAiImportModal();
                    setScriptMenuOpen(false);
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-md border border-emerald-500/35 bg-emerald-950/30 px-2 py-1.5 text-left text-xs font-semibold text-emerald-200 hover:bg-emerald-900/40"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Importar respuesta de IA (.txt / pegar)</span>
                </button>
                {onUndoLastAiImport && (
                  <button
                    type="button"
                    onClick={() => {
                      onUndoLastAiImport();
                      setScriptMenuOpen(false);
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-md border border-amber-500/35 bg-amber-950/25 px-2 py-1.5 text-left text-xs font-medium text-amber-200 hover:bg-amber-900/35"
                  >
                    <Undo2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>Deshacer última importación IA</span>
                  </button>
                )}

                <div className="my-1.5 border-t border-zinc-800" />
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                  Exportar Capítulo ({pageCount} {pageCount === 1 ? 'pág.' : 'págs.'})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onExportScript('layout-json', 'chapter');
                    setScriptMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md border border-amber-500/30 bg-amber-950/20 px-2 py-1.5 text-left text-xs font-medium text-amber-200 hover:bg-amber-950/40"
                >
                  <Save className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Guion + Coordenadas Typer (.mtyper-layout.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportScript('csv', 'chapter');
                    setScriptMenuOpen(false);
                  }}
                  className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Tabla Excel + Coordenadas (.csv UTF-8)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportScript('txt', 'chapter');
                    setScriptMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FileText className="h-3.5 w-3.5 text-sky-400" />
                  <span>Guion TXT + Coords (.txt) — Capítulo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportScript('md', 'chapter');
                    setScriptMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FileText className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Guion Markdown (.md) — Capítulo</span>
                </button>

                <div className="my-1 border-t border-zinc-800" />
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                  Exportar Solo Página Actual
                </div>
                <div className="grid grid-cols-3 gap-1 px-1 pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      onExportScript('layout-json', 'page');
                      setScriptMenuOpen(false);
                    }}
                    className="rounded border border-amber-500/30 bg-amber-950/20 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-950/40"
                  >
                    Coords JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onExportScript('txt', 'page');
                      setScriptMenuOpen(false);
                    }}
                    className="rounded border border-zinc-800 bg-zinc-900/70 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    TXT Pág.
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onExportScript('csv', 'page');
                      setScriptMenuOpen(false);
                    }}
                    className="rounded border border-zinc-800 bg-zinc-900/70 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    CSV Pág.
                  </button>
                </div>

                <div className="my-1 border-t border-zinc-800" />
                <label className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-amber-300 hover:bg-zinc-900">
                  <Upload className="h-3.5 w-3.5 shrink-0" />
                  <span>Importar Guion / Coordenadas (.json / .csv / .txt)</span>
                  <input
                    type="file"
                    accept=".mtyper-layout.json,.json,.txt,.md,.csv,application/json,text/plain,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        onImportScript(file);
                        setScriptMenuOpen(false);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onExportPng}
            title="Exportar página actual en PNG (2x)"
            className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs font-medium text-emerald-400 transition hover:border-emerald-700/70 hover:bg-emerald-950/40"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">PNG</span>
          </button>

          <button
            type="button"
            disabled={isExportingZip || pageCount === 0}
            onClick={onExportChapterZip}
            title={`Exportar Capítulo completo (${pageCount} págs.) en ZIP a resolución original`}
            className="flex items-center gap-1 rounded-md border border-emerald-700/40 bg-emerald-950/30 px-2 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-900/40 disabled:opacity-50"
          >
            {isExportingZip ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Archive className="h-3.5 w-3.5" />
            )}
            <span className="hidden 2xl:inline">ZIP</span>
          </button>

          <button
            type="button"
            onClick={onExportProject}
            title={
              sessionSavedAt
                ? `Exportar Proyecto (.mtyper.json) · Auto-guardado (${sessionSavedAt})`
                : 'Exportar Proyecto completo (.mtyper.json)'
            }
            className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 transition hover:border-indigo-500/60 hover:text-white"
          >
            <Save className="h-3.5 w-3.5 text-indigo-400" />
          </button>

          <label
            title="Importar Proyecto guardado (.mtyper.json)"
            className="flex cursor-pointer items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 transition hover:border-indigo-500/60 hover:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
            <input
              type="file"
              accept=".mtyper.json,application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportProject(file);
                e.target.value = '';
              }}
            />
          </label>

          {/* Share / Tester Access Package Button */}
          <button
            type="button"
            onClick={onOpenShareTester}
            title="Compartir app con Tester (Enlace #tester=... / .mtyper-key.json / Túnel / Build)"
            className="flex items-center gap-1 rounded-md border border-purple-500/40 bg-purple-600/15 px-2 py-1.5 text-xs font-medium text-purple-200 transition hover:bg-purple-600/30"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Tester</span>
          </button>
        </div>
      </header>

      {/* Contextual Tool Options Bar (always visible, adapts to active left-rail tool) */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 overflow-visible border-t border-zinc-800/80 bg-zinc-900/70 px-3 py-1 text-xs">
        {toolMode === 'select' && (
          <>
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-200 uppercase">
                <MousePointer2 className="h-3.5 w-3.5 text-indigo-400" />
                <span>Seleccionar (V)</span>
              </span>
              <span className="hidden h-3.5 w-px bg-zinc-800 sm:inline" />
              <span className="text-[11px] text-zinc-400">
                Haz clic en un globo para editarlo o arrastra sus bordes para ajustar el texto
              </span>
            </div>
            <div className="hidden items-center gap-2 text-[10px] text-zinc-500 lg:flex">
              <span>
                <kbd className="rounded bg-zinc-800 px-1 text-zinc-300">Space</kbd> / Rueda: mover
                lienzo
              </span>
              <span>·</span>
              <span>
                <kbd className="rounded bg-zinc-800 px-1 text-zinc-300">Supr</kbd>: borrar globo
              </span>
            </div>
          </>
        )}

        {toolMode === 'draw-bubble' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-wider text-indigo-300 uppercase">
                <SquarePlus className="h-3.5 w-3.5 text-indigo-400" />
                <span>Nuevo Globo (N)</span>
              </span>

              <button
                type="button"
                onClick={onToggleAutoOcrOnDraw}
                className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                  autoOcrOnDraw
                    ? 'border-indigo-500/70 bg-indigo-600/25 text-indigo-100'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ScanText className="h-3.5 w-3.5 text-indigo-400" />
                <span>Auto-OCR al dibujar</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                    autoOcrOnDraw
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : 'bg-zinc-800 text-zinc-500'
                  }`}
                >
                  {autoOcrOnDraw ? 'ON' : 'OFF'}
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {QUICK_SHAPES.map((item) => (
                  <button
                    key={item.shape}
                    type="button"
                    onClick={() => onChangeDefaultDrawShape(item.shape)}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                      defaultDrawShape === item.shape
                        ? 'bg-zinc-800 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
              {autoOcrOnDraw && (
                <span className="shrink-0 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] text-zinc-300">
                  Motor: <strong className="text-indigo-300">{activeOcrLabel}</strong>
                </span>
              )}
              <span className="hidden text-[10px] text-zinc-500 xl:inline">
                <kbd className="rounded bg-zinc-800 px-1 text-zinc-300">Esc</kbd> o{' '}
                <kbd className="rounded bg-zinc-800 px-1 text-zinc-300">V</kbd> para Seleccionar
              </span>
            </div>
          </>
        )}

        {toolMode === 'brush' && (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-wider text-emerald-400 uppercase">
                <Paintbrush className="h-3.5 w-3.5" />
                <span>Pincel · {activeBrushLayerName}</span>
              </span>

              <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {BRUSH_MODES.map((item) => (
                  <button
                    key={item.mode}
                    type="button"
                    onClick={() => onChangeBrushConfig({ mode: item.mode })}
                    className={`flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                      brushConfig.mode === item.mode
                        ? 'bg-zinc-800 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className={`h-3 w-3 rounded-full border ${item.swatchClass}`} />
                    <span>{item.label}</span>
                  </button>
                ))}
                <label
                  title="Pintar con el color muestreado (Cuentagotas I) o elegir uno"
                  onClick={() => onChangeBrushConfig({ mode: 'custom' })}
                  className={`flex cursor-pointer items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    brushConfig.mode === 'custom'
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <input
                    type="color"
                    value={brushConfig.customColor ?? '#ffffff'}
                    onChange={(e) =>
                      onChangeBrushConfig({ mode: 'custom', customColor: e.target.value })
                    }
                    className="h-3.5 w-3.5 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span>Color</span>
                </label>
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <span>Tamaño</span>
                <input
                  type="range"
                  min={5}
                  max={80}
                  value={brushConfig.size}
                  onChange={(e) => onChangeBrushConfig({ size: Number(e.target.value) })}
                  className="w-20 accent-emerald-500"
                />
                <span className="min-w-8 font-mono text-zinc-200">{brushConfig.size}px</span>
              </label>

              <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <span>Opacidad</span>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={Math.round(brushConfig.opacity * 100)}
                  onChange={(e) =>
                    onChangeBrushConfig({ opacity: Number(e.target.value) / 100 })
                  }
                  className="w-18 accent-emerald-500"
                />
                <span className="min-w-8 font-mono text-zinc-200">
                  {Math.round(brushConfig.opacity * 100)}%
                </span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="hidden text-[10px] text-zinc-500 2xl:inline">
                <kbd className="rounded bg-zinc-800 px-1 text-zinc-300">Alt</kbd>+clic: color
              </span>
              <button
                type="button"
                disabled={brushStrokeCount === 0}
                onClick={onUndoBrushStroke}
                title="Deshacer último trazo en esta capa (Ctrl+Z)"
                className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
              >
                <Undo2 className="h-3 w-3" />
                <span>Deshacer ({brushStrokeCount})</span>
              </button>
              <button
                type="button"
                disabled={brushStrokeCount === 0}
                onClick={onClearBrushStrokes}
                title="Limpiar trazos de la capa Pincel activa"
                className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400 transition hover:border-rose-800 hover:text-rose-300 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                <span>Limpiar</span>
              </button>
            </div>
          </>
        )}

        {toolMode === 'clone' && (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-wider text-cyan-400 uppercase">
                <Stamp className="h-3.5 w-3.5" />
                <span>Clonar · {activeBrushLayerName}</span>
              </span>

              <span
                className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                  cloneSourcePoint
                    ? 'border-cyan-500/40 bg-cyan-950/50 text-cyan-200'
                    : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                }`}
              >
                {cloneSourcePoint
                  ? `Origen: ${cloneSourcePoint.x}, ${cloneSourcePoint.y} (Alt+clic para cambiar)`
                  : 'Mantén Alt+clic para fijar el origen'}
              </span>

              <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <span>Tamaño</span>
                <input
                  type="range"
                  min={5}
                  max={80}
                  value={brushConfig.size}
                  onChange={(e) => onChangeBrushConfig({ size: Number(e.target.value) })}
                  className="w-20 accent-cyan-500"
                />
                <span className="min-w-8 font-mono text-zinc-200">{brushConfig.size}px</span>
              </label>

              <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <span>Opacidad</span>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={Math.round(brushConfig.opacity * 100)}
                  onChange={(e) =>
                    onChangeBrushConfig({ opacity: Number(e.target.value) / 100 })
                  }
                  className="w-18 accent-cyan-500"
                />
                <span className="min-w-8 font-mono text-zinc-200">
                  {Math.round(brushConfig.opacity * 100)}%
                </span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={brushStrokeCount === 0}
                onClick={onUndoBrushStroke}
                title="Deshacer último trazo o clonado en esta capa (Ctrl+Z)"
                className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
              >
                <Undo2 className="h-3 w-3" />
                <span>Deshacer ({brushStrokeCount})</span>
              </button>
              <button
                type="button"
                disabled={brushStrokeCount === 0}
                onClick={onClearBrushStrokes}
                title="Limpiar trazos de la capa Pincel activa"
                className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400 transition hover:border-rose-800 hover:text-rose-300 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                <span>Limpiar</span>
              </button>
            </div>
          </>
        )}

        {toolMode === 'eyedropper' && (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
                <Pipette className="h-3.5 w-3.5 text-amber-400" />
                <span>Cuentagotas (I)</span>
              </span>

              <div className="flex items-center gap-1.5 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px]">
                <span
                  className="h-3.5 w-3.5 rounded-xs border border-zinc-600"
                  style={{ backgroundColor: brushConfig.customColor ?? '#ffffff' }}
                />
                <span className="font-mono text-zinc-200">
                  {(brushConfig.customColor ?? '#ffffff').toUpperCase()}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  onChangeBrushConfig({ mode: 'custom' });
                  onChangeToolMode('brush');
                }}
                className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-600/20 px-2 py-0.5 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-600/30"
              >
                <Paintbrush className="h-3 w-3" />
                <span>Pintar con este color</span>
              </button>
            </div>

            <span className="hidden text-[11px] text-zinc-400 lg:inline">
              Haz clic en la página para copiar un color (incluye retoques visibles)
            </span>
          </>
        )}

        {toolMode === 'pan' && (
          <>
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-200 uppercase">
                <Hand className="h-3.5 w-3.5 text-indigo-400" />
                <span>Mover Lienzo (H)</span>
              </span>
              <span className="hidden h-3.5 w-px bg-zinc-800 sm:inline" />
              <span className="text-[11px] text-zinc-400">
                Arrastra la página para desplazarte · Usa la rueda del ratón para hacer zoom
              </span>
            </div>
            <span className="hidden text-[10px] text-zinc-500 lg:inline">
              Consejo: también puedes mover el lienzo en cualquier herramienta manteniendo{' '}
              <kbd className="rounded bg-zinc-800 px-1 text-zinc-300">Space</kbd> o el botón central
            </span>
          </>
        )}
      </div>
    </div>
  );
}
