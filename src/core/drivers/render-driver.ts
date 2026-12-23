import type { AutoFitResult } from '../engine/auto-fit';
import type { CanvasLayer } from '../types/layers';
import type {
  BoundingBox,
  BrushConfig,
  BrushStroke,
  MangaBubble,
  RoleStyleRule,
} from '../types/project-profile';

export interface LayerVisibility {
  baseImage: boolean;
  inpainted: boolean;
  brushLayer: boolean;
  bubblesOverlay: boolean;
  typesetting: boolean;
}

export interface ViewportState {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface RenderedBubblePayload {
  bubble: MangaBubble;
  style: RoleStyleRule;
  resolvedFontFamily: string;
  layout: AutoFitResult;
  /** Whether to paint a clean flat bubble fill when no LaMa inpainting raster is available */
  paintFallbackCleanFill: boolean;
}

export interface ExportOptions {
  format?: 'png' | 'jpeg';
  pixelRatio?: number;
  quality?: number;
  includeOverlays?: boolean;
}

export interface RenderDriverCallbacks {
  onSelectBubble?: (bubbleId: string | null) => void;
  onUpdateBubbleBox?: (bubbleId: string, nextBox: BoundingBox) => void;
  onCreateBubbleBox?: (box: BoundingBox) => void;
  onAddBrushStroke?: (stroke: BrushStroke, layerId: string) => void;
  onBrushBlockedByLock?: (layerName: string) => void;
  onPickColor?: (hex: string) => void;
  onCloneSourceChange?: (point: { x: number; y: number } | null) => void;
  onCloneSourceMissing?: () => void;
  onViewportChange?: (viewport: ViewportState) => void;
}

export type CanvasToolMode = 'select' | 'draw-bubble' | 'brush' | 'clone' | 'eyedropper' | 'pan';

/**
 * Abstract Rendering Driver Contract (Adapter Pattern).
 * Implementations can target Konva, Fabric.js, HTML5 Canvas2D, or Adobe Photoshop UXP
 * while keeping `src/core` completely UI- and DOM-agnostic.
 */
export interface IRenderDriver {
  readonly driverName: string;

  /** Attach driver to an opaque host container (DOM node, UXP panel, or virtual surface) */
  mount(container: unknown, callbacks?: RenderDriverCallbacks): void;
  dispose(): void;
  resize(width: number, height: number): void;

  /** Set the base scanned manga page */
  setBaseImage(imageSource: unknown, width: number, height: number): Promise<void>;

  /** Set the cleaned / LaMa-inpainted raster layer (null clears it) */
  setInpaintedLayer(imageSource: unknown | null): Promise<void>;

  /** Configure active manual cleanup brush settings */
  setBrushConfig(config: BrushConfig): void;

  /** Synchronize dynamic ordered layer stack (z-order, visibility, opacity, lock, strokes) */
  setLayers?(layers: CanvasLayer[], activeLayerId: string | null): void;

  /** Render committed manual cleanup brush strokes on the dedicated brush layer */
  renderBrushStrokes(strokes: BrushStroke[]): void;

  /** Render all speech bubble overlays and auto-fitted text nodes */
  renderBubbles(items: RenderedBubblePayload[]): void;

  setSelectedBubble(bubbleId: string | null): void;
  setToolMode(mode: CanvasToolMode): void;
  /** Enables quick pan override (e.g. while holding Space) without changing the active tool */
  setTemporaryPan?(active: boolean): void;
  /** Tracks Alt key hold for temporary Brush Eyedropper / Clone source crosshair feedback */
  setAltKeyHeld?(active: boolean): void;
  setLayerVisibility(visibility: LayerVisibility): void;

  setViewport(viewport: Partial<ViewportState>): void;
  getViewport(): ViewportState;
  fitToContainer(): void;
  fitToWidth?(): void;

  /** Export the composed canvas to a data URL or serialized representation */
  exportImage(options?: ExportOptions): Promise<string>;
}
