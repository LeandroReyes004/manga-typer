import {
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Maximize2,
  MoveHorizontal,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { assessPageCleanState } from '../core/engine/chapter-batch-clean';
import type { ChapterPage } from '../services/project-session-storage';
import { DiagnosticsMonitor } from './DiagnosticsMonitor';

interface PageNavigatorBarProps {
  pages: ChapterPage[];
  activePageIndex: number;
  zoomScale: number;
  sessionSavedAt: string | null;
  onSelectPage: (index: number) => void;
  onAddPages: (files: File[]) => void;
  onOpenDesktopPicker?: () => void;
  onRemovePage: (index: number) => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onZoomFit: () => void;
  onZoomFitWidth: () => void;
}

export function PageNavigatorBar({
  pages,
  activePageIndex,
  zoomScale,
  sessionSavedAt,
  onSelectPage,
  onAddPages,
  onOpenDesktopPicker,
  onRemovePage,
  onZoomOut,
  onZoomIn,
  onZoomFit,
  onZoomFitWidth,
}: PageNavigatorBarProps) {
  const total = pages.length;
  const activePage = pages[activePageIndex];
  const displayIndex = total > 0 ? activePageIndex + 1 : 0;

  return (
    <footer className="flex shrink-0 items-center gap-2 border-t border-zinc-800/90 bg-zinc-950/95 px-3 py-1.5">
      {/* Prev / Counter / Next */}
      <div className="flex shrink-0 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/90 px-1 py-0.5">
        <button
          type="button"
          disabled={total === 0 || activePageIndex <= 0}
          onClick={() => onSelectPage(activePageIndex - 1)}
          title="Página anterior (PageUp)"
          className="rounded p-1 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-35"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-22 text-center font-mono text-[11px] font-semibold text-zinc-100">
          Página {displayIndex} / {total}
        </span>
        <button
          type="button"
          disabled={total === 0 || activePageIndex >= total - 1}
          onClick={() => onSelectPage(activePageIndex + 1)}
          title="Página siguiente (PageDown)"
          className="rounded p-1 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-35"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Active filename pill */}
      {activePage && (
        <span
          title={activePage.fileName}
          className="hidden max-w-36 shrink-0 truncate rounded bg-zinc-900 px-2 py-1 font-mono text-[10px] text-zinc-400 xl:inline"
        >
          {activePage.fileName}
        </span>
      )}

      {/* Horizontal scrollable thumbnail strip */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
        {pages.map((page, idx) => {
          const isCurrent = idx === activePageIndex;
          const status = page.ocrReadStatus ?? 'unread';
          const statusLabel =
            status === 'failed'
              ? `Error OCR: ${page.ocrReadError || 'falló lectura'}`
              : status === 'done'
                ? page.balloons.length === 0
                  ? 'Leída (0 globos)'
                  : 'Leída'
                : page.balloons.length > 0
                  ? 'Con globos manuales (sin leer completa)'
                  : 'Sin leer';
          const cleanAssessment = assessPageCleanState(page);
          const cleanLabel =
            cleanAssessment.state === 'done'
              ? 'Limpia'
              : cleanAssessment.state === 'partial'
                ? `Limpia parcial (${cleanAssessment.cleanedBubbleIds.length}/${cleanAssessment.eligibleBubbleIds.length})`
                : cleanAssessment.state === 'review'
                  ? 'Limpieza por revisar (proyecto antiguo)'
                  : cleanAssessment.state === 'failed'
                    ? `Error limpieza: ${page.cleanError || 'falló'}`
                    : cleanAssessment.state === 'no-bubbles'
                      ? 'Sin globos'
                      : 'Sin limpiar';
          return (
            <div
              key={page.id}
              onClick={() => onSelectPage(idx)}
              title={`${idx + 1}. ${page.fileName} (${page.balloons.length} globos · ${statusLabel} · ${cleanLabel})`}
              className={`group relative flex h-10 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded border transition ${
                isCurrent
                  ? 'border-indigo-500 ring-1 ring-indigo-500/60'
                  : status === 'failed' || cleanAssessment.state === 'failed'
                    ? 'border-rose-500/70 opacity-90 hover:border-rose-400'
                    : cleanAssessment.state === 'review'
                      ? 'border-amber-500/70 opacity-90 hover:border-amber-400'
                      : 'border-zinc-800 opacity-75 hover:border-zinc-600 hover:opacity-100'
              }`}
            >
              {page.rawImage && (
                <img
                  src={page.rawImage}
                  alt={page.fileName}
                  className="h-full w-full object-cover"
                />
              )}
              <span className="absolute right-0 bottom-0 left-0 bg-black/75 text-center font-mono text-[9px] font-bold text-white">
                {idx + 1}
              </span>
              {page.balloons.length > 0 && (
                <span className="absolute top-0.5 left-0.5 rounded-full bg-indigo-600 px-1 text-[8px] font-bold text-white">
                  {page.balloons.length}
                </span>
              )}
              {status === 'failed' && (
                <span
                  aria-label="Página fallida"
                  className="absolute right-0.5 bottom-3.5 h-2 w-2 rounded-full bg-rose-500 ring-1 ring-black/80"
                />
              )}
              {status === 'done' && (
                <span
                  aria-label={page.balloons.length === 0 ? 'Leída con 0 globos' : 'Página leída'}
                  className={`absolute right-0.5 bottom-3.5 h-2 w-2 rounded-full ring-1 ring-black/80 ${
                    page.balloons.length === 0 ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                />
              )}
              {status === 'unread' && page.balloons.length > 0 && (
                <span
                  aria-label="Con globos manuales sin leer completa"
                  className="absolute right-0.5 bottom-3.5 h-2 w-2 rounded-full border border-amber-300 bg-amber-950/90"
                />
              )}
              {pages.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemovePage(idx);
                  }}
                  title="Eliminar página del capítulo"
                  className="absolute top-0.5 right-0.5 hidden rounded bg-rose-600/90 p-0.5 text-white group-hover:block"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          );
        })}

        {/* Append more pages button */}
        {onOpenDesktopPicker ? (
          <button
            type="button"
            onClick={onOpenDesktopPicker}
            title="Añadir más páginas al capítulo actual"
            className="flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded border border-dashed border-zinc-700 bg-zinc-900/50 px-2 text-[10px] font-medium text-zinc-400 transition hover:border-indigo-500/70 hover:text-indigo-300"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">+ Páginas</span>
          </button>
        ) : (
          <label
            title="Añadir más páginas al capítulo actual"
            className="flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded border border-dashed border-zinc-700 bg-zinc-900/50 px-2 text-[10px] font-medium text-zinc-400 transition hover:border-indigo-500/70 hover:text-indigo-300"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">+ Páginas</span>
            <input
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.bmp"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length > 0) onAddPages(files);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>

      {/* Right Status Bar: Zoom + Auto-Save + System Diagnostics */}
      <div className="flex shrink-0 items-center gap-2 border-l border-zinc-800/90 pl-2">
        {/* Zoom controls */}
        <div className="flex items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-900/90 p-0.5">
          <button
            type="button"
            onClick={onZoomOut}
            title="Alejar zoom"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-10 text-center font-mono text-[11px] text-zinc-200">
            {Math.round(zoomScale * 100)}%
          </span>
          <button
            type="button"
            onClick={onZoomIn}
            title="Acercar zoom"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-zinc-800" />
          <button
            type="button"
            onClick={onZoomFit}
            title="Ajustar página completa a la pantalla"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomFitWidth}
            title="Ajustar al ancho (ideal para webtoons y páginas largas)"
            className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            <MoveHorizontal className="h-3.5 w-3.5 text-indigo-400" />
            <span className="hidden sm:inline">Ancho</span>
          </button>
        </div>

        {/* Auto-save indicator */}
        {sessionSavedAt && (
          <div
            title={`Sesión auto-guardada localmente a las ${sessionSavedAt}`}
            className="hidden items-center gap-1 rounded-md border border-zinc-800/80 bg-zinc-900/60 px-2 py-1 text-[10px] text-zinc-400 lg:flex"
          >
            <Check className="h-3 w-3 text-emerald-400" />
            <span>Guardado {sessionSavedAt}</span>
          </div>
        )}

        {/* Inline System Health & Error Monitor */}
        <DiagnosticsMonitor variant="inline" />
      </div>
    </footer>
  );
}
