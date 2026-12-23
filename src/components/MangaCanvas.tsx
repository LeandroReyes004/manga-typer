import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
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
  onViewportChange: (vp: ViewportState) => void;
  onSelectBubble: (id: string | null) => void;
  onUpdateBubbleBox: (id: string, box: BoundingBox) => void;
  onCreateBubbleBox: (box: BoundingBox) => void;
  onAddBrushStroke: (stroke: BrushStroke, layerId: string) => void;
  onBrushBlockedByLock: (layerName: string) => void;
  onPickColor: (hex: string) => void;
  onCloneSourceChange: (point: { x: number; y: number } | null) => void;
  onCloneSourceMissing: () => void;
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
  onViewportChange,
  onSelectBubble,
  onUpdateBubbleBox,
  onCreateBubbleBox,
  onAddBrushStroke,
  onBrushBlockedByLock,
  onPickColor,
  onCloneSourceChange,
  onCloneSourceMissing,
  onDropFiles,
  onDropTesterConfig,
  onDriverReady,
}: MangaCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const driverRef = useRef<IRenderDriver | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const toolModeRef = useRef<CanvasToolMode>(toolMode);
  toolModeRef.current = toolMode;

  const callbacksRef = useRef({
    onViewportChange,
    onSelectBubble,
    onUpdateBubbleBox,
    onCreateBubbleBox,
    onAddBrushStroke,
    onBrushBlockedByLock,
    onPickColor,
    onCloneSourceChange,
    onCloneSourceMissing,
  });
  callbacksRef.current = {
    onViewportChange,
    onSelectBubble,
    onUpdateBubbleBox,
    onCreateBubbleBox,
    onAddBrushStroke,
    onBrushBlockedByLock,
    onPickColor,
    onCloneSourceChange,
    onCloneSourceMissing,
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
      onPickColor: (hex) => callbacksRef.current.onPickColor(hex),
      onCloneSourceChange: (point) => callbacksRef.current.onCloneSourceChange(point),
      onCloneSourceMissing: () => callbacksRef.current.onCloneSourceMissing(),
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

    let altIntercepted = false;

    const onKeyDown = (e: KeyboardEvent) => {
      // Prevent Alt / Alt+click from activating the OS/Electron window menu in Brush (eyedropper) and Clone (source)
      if (e.key === 'Alt' && (toolModeRef.current === 'clone' || toolModeRef.current === 'brush')) {
        e.preventDefault();
        altIntercepted = true;
        driver.setAltKeyHeld?.(true);
        return;
      }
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
      if (e.key === 'Alt') {
        if (
          altIntercepted ||
          toolModeRef.current === 'clone' ||
          toolModeRef.current === 'brush'
        ) {
          e.preventDefault();
        }
        altIntercepted = false;
        driver.setAltKeyHeld?.(false);
        return;
      }
      if (e.code === 'Space') {
        driver.setTemporaryPan(false);
      }
    };

    const onBlur = () => {
      altIntercepted = false;
      driver.setAltKeyHeld?.(false);
      driver.setTemporaryPan(false);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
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
    </main>
  );
}
