import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  CanvasToolMode,
  IRenderDriver,
  RenderedBubblePayload,
  ViewportState,
} from '../core/drivers/render-driver';
import type { CanvasLayer } from '../core/types/layers';
import type { BoundingBox, BrushConfig, BrushStroke } from '../core/types/project-profile';
import { KonvaRenderDriver } from '../services/konva-render-driver';

interface MangaCanvasProps {
  baseImage: HTMLImageElement | null;
  inpaintedImage: HTMLImageElement | null;
  layers: CanvasLayer[];
  activeLayerId: string | null;
  brushConfig: BrushConfig;
  renderedBubbles: RenderedBubblePayload[];
  selectedBubbleId: string | null;
  toolMode: CanvasToolMode;
  viewport: ViewportState;
  onViewportChange: (vp: ViewportState) => void;
  onSelectBubble: (id: string | null) => void;
  onUpdateBubbleBox: (id: string, box: BoundingBox) => void;
  onCreateBubbleBox: (box: BoundingBox) => void;
  onAddBrushStroke: (stroke: BrushStroke, layerId: string) => void;
  onBrushBlockedByLock: (layerName: string) => void;
  onDropFiles: (files: File[]) => void;
  onDropTesterConfig?: (file: File) => void;
  onDriverReady: (driver: IRenderDriver) => void;
}

export function MangaCanvas({
  baseImage,
  inpaintedImage,
  layers,
  activeLayerId,
  brushConfig,
  renderedBubbles,
  selectedBubbleId,
  toolMode,
  viewport,
  onViewportChange,
  onSelectBubble,
  onUpdateBubbleBox,
  onCreateBubbleBox,
  onAddBrushStroke,
  onBrushBlockedByLock,
  onDropFiles,
  onDropTesterConfig,
  onDriverReady,
}: MangaCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const driverRef = useRef<IRenderDriver | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const callbacksRef = useRef({
    onViewportChange,
    onSelectBubble,
    onUpdateBubbleBox,
    onCreateBubbleBox,
    onAddBrushStroke,
    onBrushBlockedByLock,
  });
  callbacksRef.current = {
    onViewportChange,
    onSelectBubble,
    onUpdateBubbleBox,
    onCreateBubbleBox,
    onAddBrushStroke,
    onBrushBlockedByLock,
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const driver = new KonvaRenderDriver();
    driver.mount(el, {
      onSelectBubble: (id) => callbacksRef.current.onSelectBubble(id),
      onUpdateBubbleBox: (id, box) => callbacksRef.current.onUpdateBubbleBox(id, box),
      onCreateBubbleBox: (box) => {
        if (box.width < 24 || box.height < 18) return;
        callbacksRef.current.onCreateBubbleBox(box);
      },
      onAddBrushStroke: (stroke, layerId) =>
        callbacksRef.current.onAddBrushStroke(stroke, layerId),
      onBrushBlockedByLock: (layerName) =>
        callbacksRef.current.onBrushBlockedByLock(layerName),
      onViewportChange: (vp) => callbacksRef.current.onViewportChange(vp),
    });

    driverRef.current = driver;
    onDriverReady(driver);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      driver.resize(width, height);
    });
    observer.observe(el);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      driver.setTemporaryPan(true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        driver.setTemporaryPan(false);
      }
    };

    const onBlur = () => {
      driver.setTemporaryPan(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      observer.disconnect();
      driver.dispose();
      driverRef.current = null;
    };
  }, [onDriverReady]);

  useEffect(() => {
    const driver = driverRef.current;
    if (!driver || !baseImage) return;
    void driver
      .setBaseImage(
        baseImage,
        baseImage.naturalWidth || baseImage.width,
        baseImage.naturalHeight || baseImage.height,
      )
      .then(() => {
        driver.fitToContainer();
      });
  }, [baseImage]);

  useEffect(() => {
    const driver = driverRef.current;
    if (!driver) return;
    void driver.setInpaintedLayer(inpaintedImage);
  }, [inpaintedImage]);

  useEffect(() => {
    driverRef.current?.setLayers?.(layers, activeLayerId);
  }, [layers, activeLayerId]);

  useEffect(() => {
    driverRef.current?.setBrushConfig(brushConfig);
  }, [brushConfig]);

  useEffect(() => {
    driverRef.current?.setSelectedBubble(selectedBubbleId);
  }, [selectedBubbleId]);

  useEffect(() => {
    driverRef.current?.setToolMode(toolMode);
  }, [toolMode]);

  useEffect(() => {
    driverRef.current?.renderBubbles(renderedBubbles);
  }, [renderedBubbles]);

  const handleZoom = (delta: number) => {
    const driver = driverRef.current;
    if (!driver) return;
    const current = driver.getViewport();
    driver.setViewport({ scale: current.scale * delta });
  };

  const handleFit = () => {
    driverRef.current?.fitToContainer();
  };

  return (
    <main
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFiles(false);
        const allFiles = Array.from(e.dataTransfer.files);
        const testerFile = allFiles.find((f) => f.name.toLowerCase().endsWith('.mtyper-key.json'));
        if (testerFile && onDropTesterConfig) {
          onDropTesterConfig(testerFile);
          return;
        }
        const imageFiles = allFiles.filter((f) => f.type.startsWith('image/'));
        if (imageFiles.length > 0) {
          onDropFiles(imageFiles);
        }
      }}
      className="canvas-grid-bg relative flex min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Drag & Drop multi-page overlay */}
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-indigo-400 bg-indigo-950/75 text-indigo-100 backdrop-blur-xs">
          <ImagePlus className="mb-2 h-10 w-10 text-indigo-300" />
          <div className="text-sm font-semibold">Suelta tus páginas de manga/webtoon aquí</div>
          <div className="mt-1 text-xs text-indigo-300">
            Se ordenarán automáticamente por nombre (01.jpg, 02.jpg...)
          </div>
        </div>
      )}

      {/* Bottom floating HUD */}
      <div className="pointer-events-none absolute right-4 bottom-4 left-4 flex items-center justify-between">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-zinc-800/90 bg-zinc-950/90 px-3 py-1 text-[11px] text-zinc-400 shadow-lg backdrop-blur">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span>{driverRef.current?.driverName ?? 'Konva.js Canvas2D Adapter'}</span>
          {toolMode === 'draw-bubble' && (
            <span className="ml-1 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
              Arrastra para encerrar globos · Space o Rueda + arrastrar para mover
            </span>
          )}
          {toolMode === 'brush' && (
            <span className="ml-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
              Pinta sobre la capa Pincel activa · Ctrl+Z deshace
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-zinc-800/90 bg-zinc-950/90 p-1 shadow-lg backdrop-blur">
          <button
            type="button"
            onClick={() => handleZoom(0.85)}
            title="Alejar"
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-11 text-center font-mono text-[11px] text-zinc-200">
            {Math.round(viewport.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => handleZoom(1.18)}
            title="Acercar"
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-4 w-px bg-zinc-800" />
          <button
            type="button"
            onClick={handleFit}
            title="Ajustar página a pantalla"
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </main>
  );
}
