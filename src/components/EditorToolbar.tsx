import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  BookOpenCheck,
  Check,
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
  Redo2,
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
  UserCog,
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

type OpenMenuKey =
  | 'file'
  | 'profile'
  | 'share'
  | 'read'
  | 'clean'
  | 'translate'
  | 'export'
  | null;

interface EditorToolbarProps {
  profiles: ProjectProfile[];
  activeProfile: ProjectProfile;
  onSelectProfile: (profileId: string) => void;
  onOpenNewProfileModal: () => void;
  onExportActiveProfile: () => void;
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
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo: () => void;
  onRedo: () => void;
  aiMode: AIPipelineMode;
  hybridOcrEngine: HybridOcrEngine;
  cloudProvider: CloudApiProvider;
  pipelineProgress: PipelineProgressEvent | null;
  isExportingZip: boolean;
  pageCount: number;
  onRunAutoDetect?: () => void;
  onRunAutoDetectChapter: () => void;
  isBatchReadingChapter?: boolean;
  chapterUnreadSummaryCount?: number;
  onOpenBatchSummary?: () => void;
  onRunCleanPage: () => void;
  onRunCleanChapter?: () => void;
  isBatchCleaningChapter?: boolean;
  chapterCleanReviewCount?: number;
  onOpenBatchCleanSummary?: () => void;
  onRunTranslatePage: () => void;
  onRunOcrPage: () => void;
  onRunFullPipeline: () => void;
  onOpenAIConfig: () => void;
  onOpenShareTester: () => void;
  onUploadImages: (files: File[]) => void;
  onAppendImages: (files: File[]) => void;
  onOpenDesktopPicker?: () => void;
  onOpenDesktopAppendPicker?: () => void;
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
  onExportActiveProfile,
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
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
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
  onRunCleanPage,
  onRunCleanChapter,
  isBatchCleaningChapter = false,
  chapterCleanReviewCount = 0,
  onOpenBatchCleanSummary,
  onRunTranslatePage,
  onRunOcrPage,
  onRunFullPipeline,
  onOpenAIConfig,
  onOpenShareTester,
  onUploadImages,
  onAppendImages,
  onOpenDesktopPicker,
  onOpenDesktopAppendPicker,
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
  const [openMenu, setOpenMenu] = useState<OpenMenuKey>(null);
  const [menuStyle, setMenuStyle] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    width: number;
  } | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const portalMenuRef = useRef<HTMLDivElement | null>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Hidden file inputs kept mounted outside dropdowns so triggers always fire reliably
  const replaceImagesInputRef = useRef<HTMLInputElement | null>(null);
  const appendImagesInputRef = useRef<HTMLInputElement | null>(null);
  const importProjectInputRef = useRef<HTMLInputElement | null>(null);
  const importScriptInputRef = useRef<HTMLInputElement | null>(null);

  const isRunning = pipelineProgress !== null;
  const isBatchBusy = isBatchReadingChapter || isBatchCleaningChapter;
  const isBusy = isRunning || isBatchBusy;

  const MENU_CONFIG: Record<
    Exclude<OpenMenuKey, null>,
    { width: number; align: 'left' | 'right' }
  > = {
    file: { width: 264, align: 'left' },
    profile: { width: 276, align: 'left' },
    share: { width: 264, align: 'left' },
    read: { width: 276, align: 'right' },
    clean: { width: 276, align: 'right' },
    translate: { width: 312, align: 'right' },
    export: { width: 264, align: 'right' },
  };

  const computePortalMenuPosition = useCallback((key: Exclude<OpenMenuKey, null>) => {
    const trigger = activeTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const cfg = MENU_CONFIG[key];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(cfg.width, Math.max(200, vw - 16));
    const rawLeft = cfg.align === 'left' ? rect.left : rect.right - width;
    const left = Math.round(Math.max(8, Math.min(rawLeft, vw - width - 8)));
    const top = Math.round(Math.min(rect.bottom + 6, Math.max(8, vh - 140)));
    const maxHeight = Math.max(120, Math.round(vh - top - 12));
    setMenuStyle({ top, left, maxHeight, width });
  }, []);

  const toggleMenu = (
    key: Exclude<OpenMenuKey, null>,
    triggerEl: HTMLButtonElement | null,
  ) => {
    setOpenMenu((curr) => {
      if (curr === key) {
        activeTriggerRef.current = null;
        setMenuStyle(null);
        return null;
      }
      activeTriggerRef.current = triggerEl;
      return key;
    });
  };

  useLayoutEffect(() => {
    if (!openMenu) {
      setMenuStyle(null);
      return;
    }
    computePortalMenuPosition(openMenu);
    const onReposition = () => computePortalMenuPosition(openMenu);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [openMenu, computePortalMenuPosition]);

  useEffect(() => {
    if (!openMenu) return;
    const onOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const inHeader = Boolean(headerRef.current?.contains(target));
      const inPortal = Boolean(portalMenuRef.current?.contains(target));
      if (!inHeader && !inPortal) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onOutsideClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onOutsideClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  return (
    <div className="relative z-30 shrink-0 border-b border-zinc-800/90 bg-zinc-950">
      {/* Hidden native file inputs */}
      <input
        ref={replaceImagesInputRef}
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
      <input
        ref={appendImagesInputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,.bmp"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onAppendImages(files);
          e.target.value = '';
        }}
      />
      <input
        ref={importProjectInputRef}
        type="file"
        accept=".mtyper.json,application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImportProject(file);
          e.target.value = '';
        }}
      />
      <input
        ref={importScriptInputRef}
        type="file"
        accept=".mtyper-layout.json,.json,.txt,.md,.csv,application/json,text/plain,text/csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImportScript(file);
          e.target.value = '';
        }}
      />

      {/* Ordered Top Menu & Workflow Bar (1 single row at 1366x768, gracefully wraps on smaller windows) */}
      <header
        ref={headerRef}
        data-testid="top-menu-bar"
        className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-1"
      >
        {/* Left: Brand + Archivo / Perfil / Compartir + Compact Language */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="flex shrink-0 items-center gap-1.5 pr-1">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white shadow-sm shadow-indigo-950">
              <Wand2 className="h-4 w-4" />
            </div>
            <div className="hidden leading-tight 2xl:block">
              <div className="text-xs font-semibold tracking-tight text-zinc-100">
                Manga Typer
              </div>
              <div className="text-[10px] text-zinc-500">AI Studio</div>
            </div>
          </div>

          <div className="h-5 w-px shrink-0 bg-zinc-800" />

          {/* Menu: Archivo */}
          <div className="relative shrink-0">
            <button
              type="button"
              data-menu-trigger="file"
              onClick={(e) => toggleMenu('file', e.currentTarget)}
              aria-expanded={openMenu === 'file'}
              className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                openMenu === 'file'
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-200 hover:bg-zinc-900 hover:text-white'
              }`}
            >
              <span>Archivo</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>
          </div>

          {/* Menu: Perfil */}
          <div className="relative shrink-0">
            <button
              type="button"
              data-menu-trigger="profile"
              onClick={(e) => toggleMenu('profile', e.currentTarget)}
              aria-expanded={openMenu === 'profile'}
              title={`Perfil activo: ${activeProfile.name} (${activeProfile.seriesTitle})`}
              className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                openMenu === 'profile'
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-200 hover:bg-zinc-900 hover:text-white'
              }`}
            >
              <span>Perfil</span>
              <span className="hidden max-w-28 truncate rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] text-indigo-300 xl:inline">
                {activeProfile.name}
              </span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>
          </div>

          {/* Menu: Compartir (sin Ajustes IA y claves — ya está en ⚙) */}
          <div className="relative shrink-0">
            <button
              type="button"
              data-menu-trigger="share"
              onClick={(e) => toggleMenu('share', e.currentTarget)}
              aria-expanded={openMenu === 'share'}
              className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                openMenu === 'share'
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-200 hover:bg-zinc-900 hover:text-white'
              }`}
            >
              <Share2 className="h-3.5 w-3.5 text-purple-400" />
              <span>Compartir</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>
          </div>

          <div className="h-5 w-px shrink-0 bg-zinc-800" />

          {/* Quick Source -> Target Language Switcher */}
          <div
            title="Idioma origen y destino (sincronizado con Ajustes IA)"
            className="flex shrink-0 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/90 px-2 py-1 text-[11px]"
          >
            <Languages className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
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
                JA
              </option>
              <option value="ko" className="bg-zinc-900">
                KO
              </option>
              <option value="en" className="bg-zinc-900">
                EN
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
                ES
              </option>
              <option value="es-es" className="bg-zinc-900">
                ES-ES
              </option>
              <option value="en" className="bg-zinc-900">
                EN
              </option>
            </select>
          </div>

          {/* Undo / Redo (Ctrl+Z / Ctrl+Y) */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-900/90 p-0.5">
            <button
              type="button"
              disabled={!canUndo || isBatchBusy}
              onClick={onUndo}
              aria-label="Deshacer"
              title={
                isBatchBusy
                  ? 'Deshacer no disponible mientras corre un lote'
                  : canUndo && undoLabel
                    ? `Deshacer: ${undoLabel} (Ctrl+Z)`
                    : 'Deshacer (Ctrl+Z)'
              }
              className="rounded p-1 text-zinc-300 transition hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo || isBatchBusy}
              onClick={onRedo}
              aria-label="Rehacer"
              title={
                isBatchBusy
                  ? 'Rehacer no disponible mientras corre un lote'
                  : canRedo && redoLabel
                    ? `Rehacer: ${redoLabel} (Ctrl+Y)`
                    : 'Rehacer (Ctrl+Y)'
              }
              className="rounded p-1 text-zinc-300 transition hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Right: Ordered 4-Step Workflow (Leer -> Limpiar -> Traducir -> Todo en esta página) + Exportar + ⚙ */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Step 1: Leer */}
          <div className="relative">
            <button
              type="button"
              data-menu-trigger="read"
              disabled={isBusy}
              onClick={(e) => toggleMenu('read', e.currentTarget)}
              aria-expanded={openMenu === 'read'}
              className={`flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                openMenu === 'read'
                  ? 'border-sky-400 bg-sky-500/25 text-sky-100'
                  : 'border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
              }`}
            >
              {isBatchReadingChapter ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
              ) : (
                <ScanEye className="h-3.5 w-3.5 text-sky-400" />
              )}
              <span>Leer</span>
              {chapterUnreadSummaryCount > 0 && !isBatchReadingChapter && (
                <span className="rounded-full bg-amber-500/90 px-1.5 text-[10px] font-bold text-zinc-950">
                  {chapterUnreadSummaryCount}
                </span>
              )}
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>
          </div>

          {/* Step 2: Limpiar */}
          <div className="relative">
            <button
              type="button"
              data-menu-trigger="clean"
              disabled={isBusy}
              onClick={(e) => toggleMenu('clean', e.currentTarget)}
              aria-expanded={openMenu === 'clean'}
              className={`flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                openMenu === 'clean'
                  ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
              }`}
            >
              {isBatchCleaningChapter ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
              ) : (
                <Eraser className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span>Limpiar</span>
              {chapterCleanReviewCount > 0 && !isBatchCleaningChapter && (
                <span className="rounded-full bg-orange-500/90 px-1.5 text-[10px] font-bold text-zinc-950">
                  {chapterCleanReviewCount}
                </span>
              )}
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>
          </div>

          {/* Step 3: Traducir */}
          <div className="relative">
            <button
              type="button"
              data-menu-trigger="translate"
              onClick={(e) => toggleMenu('translate', e.currentTarget)}
              aria-expanded={openMenu === 'translate'}
              className={`flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold transition ${
                openMenu === 'translate'
                  ? 'border-indigo-400 bg-indigo-500/25 text-indigo-100'
                  : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25'
              }`}
            >
              <FileText className="h-3.5 w-3.5 text-indigo-400" />
              <span>Traducir</span>
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>
          </div>

          {/* Step 4: Todo en esta página */}
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunFullPipeline}
            title="Ejecutar Leer + Limpiar + Traducir solo en la página actual"
            className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{isRunning ? `${pipelineProgress.percent}%` : 'Todo en esta página'}</span>
          </button>

          <div className="h-5 w-px bg-zinc-800" />

          {/* Visible Exportar Button (PNG & ZIP) */}
          <div className="relative">
            <button
              type="button"
              data-menu-trigger="export"
              disabled={pageCount === 0}
              onClick={(e) => toggleMenu('export', e.currentTarget)}
              aria-expanded={openMenu === 'export'}
              title="Exportar página actual en PNG o capítulo completo en ZIP"
              className={`flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold transition disabled:opacity-45 ${
                openMenu === 'export'
                  ? 'border-emerald-400 bg-emerald-900/50 text-emerald-100'
                  : 'border-emerald-700/50 bg-emerald-950/35 text-emerald-300 hover:bg-emerald-900/45'
              }`}
            >
              {isExportingZip ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Exportar</span>
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>
          </div>

          {/* Ajustes IA y claves (⚙) */}
          <button
            type="button"
            onClick={onOpenAIConfig}
            title="Ajustes IA, claves API, cleaner local y glosario"
            aria-label="Ajustes IA y claves"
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
        </div>
      </header>

      {/* Portal-rendered dropdown menus (always above canvas & clamped to viewport at any window size) */}
      {openMenu &&
        menuStyle &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={portalMenuRef}
            data-testid={`dropdown-menu-${openMenu}`}
            role="menu"
            style={{
              position: 'fixed',
              top: menuStyle.top,
              left: menuStyle.left,
              width: menuStyle.width,
              maxHeight: menuStyle.maxHeight,
              zIndex: 45,
            }}
            className="overflow-y-auto rounded-lg border border-zinc-700/90 bg-zinc-950 p-1.5 shadow-2xl shadow-black/80"
          >
            {openMenu === 'file' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    if (onOpenDesktopPicker) onOpenDesktopPicker();
                    else replaceImagesInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <ImagePlus className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Abrir imágenes (nuevo capítulo)...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    if (onOpenDesktopAppendPicker) onOpenDesktopAppendPicker();
                    else appendImagesInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Añadir páginas al capítulo...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onLoadSamplePage();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-zinc-900"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <span>Cargar página Demo</span>
                </button>

                <div className="my-1.5 border-t border-zinc-800" />

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    importProjectInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Abrir proyecto (.mtyper.json)...</span>
                </button>
                <button
                  type="button"
                  disabled={pageCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    onExportProject();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Guardar proyecto (.mtyper.json)</span>
                </button>
                {sessionSavedAt && (
                  <div className="px-2 py-0.5 text-[10px] text-zinc-500">
                    Auto-guardado local: {sessionSavedAt}
                  </div>
                )}

                <div className="my-1.5 border-t border-zinc-800" />

                <button
                  type="button"
                  disabled={pageCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    onExportPng();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-emerald-300 hover:bg-zinc-900 disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Exportar página actual (PNG 2x)</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingZip || pageCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    onExportChapterZip();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-emerald-300 hover:bg-zinc-900 disabled:opacity-45"
                >
                  <Archive className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Exportar capítulo completo (ZIP)</span>
                </button>
              </>
            )}

            {openMenu === 'profile' && (
              <>
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                  Perfil tipográfico activo
                </div>
                <div className="max-h-56 space-y-0.5 overflow-y-auto">
                  {profiles.map((p) => {
                    const isActive = p.id === activeProfile.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectProfile(p.id);
                          setOpenMenu(null);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                          isActive
                            ? 'bg-indigo-600/20 font-semibold text-indigo-100'
                            : 'text-zinc-200 hover:bg-zinc-900'
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          {p.name}{' '}
                          <span className="text-[10px] font-normal text-zinc-400">
                            ({p.seriesTitle})
                          </span>
                        </span>
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-400" />}
                      </button>
                    );
                  })}
                </div>
                <div className="my-1.5 border-t border-zinc-800" />
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenNewProfileModal();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-indigo-200 hover:bg-indigo-950/40"
                >
                  <UserCog className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Crear / editar perfiles, fuentes y glosario...</span>
                </button>
              </>
            )}

            {openMenu === 'share' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenShareTester();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-purple-200 hover:bg-purple-950/35"
                >
                  <Share2 className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                  <span>Modo Tester / Enlace rápido...</span>
                </button>
                <div className="my-1.5 border-t border-zinc-800" />
                <button
                  type="button"
                  disabled={pageCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    onExportProject();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Exportar proyecto (.mtyper.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportActiveProfile();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>Exportar perfil de serie (.profile.json)</span>
                </button>
              </>
            )}

            {openMenu === 'read' && (
              <>
                {onRunAutoDetect ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setOpenMenu(null);
                      onRunAutoDetect();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-sky-100 hover:bg-sky-950/45 disabled:opacity-45"
                  >
                    <ScanEye className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span>Auto-Detectar página actual</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setOpenMenu(null);
                      onRunOcrPage();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-sky-100 hover:bg-sky-950/45 disabled:opacity-45"
                  >
                    <ScanText className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span>Leer OCR en página actual</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy || pageCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    onRunAutoDetectChapter();
                  }}
                  className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-teal-200 hover:bg-teal-950/45 disabled:opacity-45"
                >
                  <BookOpenCheck className="h-3.5 w-3.5 shrink-0 text-teal-400" />
                  <span>Detectar y leer todo el capítulo ({pageCount} págs.)</span>
                </button>

                {onRunAutoDetect && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setOpenMenu(null);
                      onRunOcrPage();
                    }}
                    className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-zinc-900 disabled:opacity-45"
                  >
                    <ScanText className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    <span>Releer globos actuales (solo OCR)</span>
                  </button>
                )}

                {onOpenBatchSummary && chapterUnreadSummaryCount > 0 && (
                  <>
                    <div className="my-1.5 border-t border-zinc-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenBatchSummary();
                      }}
                      className="flex w-full items-center gap-2 rounded-md bg-amber-950/30 px-2 py-1.5 text-left text-xs font-medium text-amber-200 hover:bg-amber-900/40"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>Revisar incidencias OCR ({chapterUnreadSummaryCount})</span>
                    </button>
                  </>
                )}
              </>
            )}

            {openMenu === 'clean' && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setOpenMenu(null);
                    onRunCleanPage();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-emerald-100 hover:bg-emerald-950/45 disabled:opacity-45"
                >
                  <Eraser className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Limpiar página actual (Inpaint)</span>
                </button>
                {onRunCleanChapter && (
                  <button
                    type="button"
                    disabled={isBusy || pageCount === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      onRunCleanChapter();
                    }}
                    className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-emerald-200 hover:bg-emerald-950/45 disabled:opacity-45"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>Limpiar todo el capítulo ({pageCount} págs.)</span>
                  </button>
                )}
                {onOpenBatchCleanSummary && chapterCleanReviewCount > 0 && (
                  <>
                    <div className="my-1.5 border-t border-zinc-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenBatchCleanSummary();
                      }}
                      className="flex w-full items-center gap-2 rounded-md bg-orange-950/30 px-2 py-1.5 text-left text-xs font-medium text-orange-200 hover:bg-orange-900/40"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                      <span>Revisar limpieza ({chapterCleanReviewCount})</span>
                    </button>
                  </>
                )}
              </>
            )}

            {openMenu === 'translate' && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setOpenMenu(null);
                    onRunTranslatePage();
                  }}
                  className="flex w-full items-center gap-2 rounded-md border border-indigo-500/45 bg-indigo-600/20 px-2 py-1.5 text-left text-xs font-semibold text-indigo-100 hover:bg-indigo-600/35 disabled:opacity-45"
                >
                  <Languages className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                  <span>Traducir página actual con API</span>
                </button>

                <div className="my-1.5 border-t border-zinc-800" />
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-indigo-300 uppercase">
                  Traducción Externa sin API Key ({pageCount}{' '}
                  {pageCount === 1 ? 'pág.' : 'págs.'})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportForAi(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md border border-indigo-500/35 bg-indigo-950/35 px-2 py-1.5 text-left text-xs font-semibold text-indigo-100 hover:bg-indigo-900/45"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Exportar para IA (.txt) — Todo el capítulo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportForAi(true);
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-teal-400" />
                  <span>Exportar para IA (.txt) — Solo pendientes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenAiImportModal();
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-md border border-emerald-500/35 bg-emerald-950/30 px-2 py-1.5 text-left text-xs font-semibold text-emerald-200 hover:bg-emerald-900/40"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Importar respuesta de IA (.txt / pegar)</span>
                </button>
                {onUndoLastAiImport && (
                  <button
                    type="button"
                    disabled={isBatchBusy}
                    onClick={() => {
                      setOpenMenu(null);
                      onUndoLastAiImport();
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-md border border-amber-500/35 bg-amber-950/25 px-2 py-1.5 text-left text-xs font-medium text-amber-200 hover:bg-amber-900/35 disabled:opacity-40"
                  >
                    <Undo2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>Deshacer última importación IA</span>
                  </button>
                )}

                <div className="my-1.5 border-t border-zinc-800" />
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                  Guion y Coordenadas ({pageCount} {pageCount === 1 ? 'pág.' : 'págs.'})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportScript('layout-json', 'chapter');
                  }}
                  className="flex w-full items-center gap-2 rounded-md border border-amber-500/30 bg-amber-950/20 px-2 py-1.5 text-left text-xs font-medium text-amber-200 hover:bg-amber-950/40"
                >
                  <Save className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Guion + Coordenadas (.mtyper-layout.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportScript('csv', 'chapter');
                  }}
                  className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Tabla Excel + Coordenadas (.csv UTF-8)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportScript('txt', 'chapter');
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>Guion TXT + Coords (.txt) — Capítulo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportScript('md', 'chapter');
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Guion Markdown (.md) — Capítulo</span>
                </button>

                <div className="my-1 border-t border-zinc-800" />
                <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                  Solo Página Actual
                </div>
                <div className="grid grid-cols-3 gap-1 px-1 pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onExportScript('layout-json', 'page');
                    }}
                    className="rounded border border-amber-500/30 bg-amber-950/20 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-950/40"
                  >
                    Coords JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onExportScript('txt', 'page');
                    }}
                    className="rounded border border-zinc-800 bg-zinc-900/70 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    TXT Pág.
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onExportScript('csv', 'page');
                    }}
                    className="rounded border border-zinc-800 bg-zinc-900/70 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    CSV Pág.
                  </button>
                </div>

                <div className="my-1 border-t border-zinc-800" />
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    importScriptInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-amber-300 hover:bg-zinc-900"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0" />
                  <span>Importar Guion / Coordenadas (.json / .csv / .txt)</span>
                </button>
              </>
            )}

            {openMenu === 'export' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onExportPng();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-emerald-200 hover:bg-zinc-900"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Exportar página actual (PNG 2x)</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingZip || pageCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    onExportChapterZip();
                  }}
                  className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-emerald-200 hover:bg-zinc-900 disabled:opacity-45"
                >
                  <Archive className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Exportar capítulo completo (ZIP · {pageCount} págs.)</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}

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
                        ? 'bg-indigo-600 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="hidden text-[11px] text-zinc-400 xl:inline">
              {autoOcrOnDraw
                ? hybridOcrEngine === 'gemini-vision-crops'
                  ? `Arrastra sobre un texto → ${cloudProvider === 'nvidia' ? 'NVIDIA NIM' : cloudProvider === 'auto-fallback' ? 'Auto-Fallback' : 'Gemini'} Vision`
                  : hybridOcrEngine === 'rapidocr-native'
                    ? 'Arrastra sobre un texto → RapidOCR local (sin API key)'
                    : 'Arrastra sobre un texto → Tesseract local'
                : 'Arrastra sobre el lienzo para dibujar un globo nuevo'}
            </span>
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
