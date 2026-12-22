import Konva from 'konva';
import { sampleBalloonFillColorFromImage } from './canvas-inpainter';
import { buildCanvasFontStack, computeKonvaTextBoxGeometry } from './text-box-geometry';
import type {
  CanvasToolMode,
  ExportOptions,
  IRenderDriver,
  LayerVisibility,
  RenderDriverCallbacks,
  RenderedBubblePayload,
  ViewportState,
} from '../core/drivers/render-driver';
import {
  BUILTIN_LAYER_IDS,
  createDefaultLayers,
  resolveTargetBrushLayer,
  type CanvasLayer,
} from '../core/types/layers';
import type {
  BoundingBox,
  BrushConfig,
  BrushMode,
  BrushStroke,
  TextGradientFill,
  TextRole,
} from '../core/types/project-profile';

const ROLE_COLORS: Record<TextRole, string> = {
  dialogue: '#6366f1',
  shout: '#ef4444',
  whisper: '#06b6d4',
  thought: '#a855f7',
  narration: '#f59e0b',
  floating: '#f43f5e',
  sfx: '#ec4899',
  sign: '#10b981',
};

function createScreentoneTile(spacing = 8, dotRadius = 1.8): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = spacing;
  tile.height = spacing;
  const ctx = tile.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f6f6f4';
    ctx.fillRect(0, 0, spacing, spacing);
    ctx.fillStyle = '#18181b';
    ctx.beginPath();
    ctx.arc(spacing * 0.25, spacing * 0.25, dotRadius, 0, Math.PI * 2);
    ctx.arc(spacing * 0.75, spacing * 0.75, dotRadius, 0, Math.PI * 2);
    ctx.fill();
  }
  return tile;
}

function buildTextGradientAttrs(
  gradient: TextGradientFill | undefined,
  boxWidth: number,
  boxHeight: number,
  solidFill: string,
): Record<string, unknown> {
  if (!gradient || !gradient.enabled || gradient.stops.length < 2) {
    return {
      fillPriority: 'color',
      fill: solidFill,
    };
  }

  const sortedStops = [...gradient.stops].sort((a, b) => a.offset - b.offset);
  const colorStops: Array<number | string> = [];
  for (const stop of sortedStops) {
    colorStops.push(Math.max(0, Math.min(1, stop.offset)), stop.color);
  }

  const w = Math.max(1, boxWidth);
  const h = Math.max(1, boxHeight);

  if (gradient.type === 'radial') {
    const center = { x: w / 2, y: h / 2 };
    return {
      fillPriority: 'radial-gradient',
      fillRadialGradientStartPoint: center,
      fillRadialGradientEndPoint: center,
      fillRadialGradientStartRadius: 0,
      fillRadialGradientEndRadius: Math.max(w, h) * 0.58,
      fillRadialGradientColorStops: colorStops,
    };
  }

  const rad = ((gradient.angle - 90) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const halfLen = (Math.abs(w * cos) + Math.abs(h * sin)) / 2;

  return {
    fillPriority: 'linear-gradient',
    fillLinearGradientStartPoint: {
      x: w / 2 - cos * halfLen,
      y: h / 2 - sin * halfLen,
    },
    fillLinearGradientEndPoint: {
      x: w / 2 + cos * halfLen,
      y: h / 2 + sin * halfLen,
    },
    fillLinearGradientColorStops: colorStops,
  };
}

/**
 * Konva.js adapter implementing `IRenderDriver` with full dynamic layer stack support:
 * - Dynamic z-ordering (reordering layers updates Konva zIndex in real time)
 * - Per-layer visibility, opacity (0..100%), and lock protection
 * - Multiple custom Brush/Redraw layers and Free-Text/SFX layers
 * - 60fps live auto-fit recalculation during bubble resize/drag
 */
export class KonvaRenderDriver implements IRenderDriver {
  readonly driverName = 'Konva.js Canvas2D Adapter';

  private stage: Konva.Stage | null = null;
  private konvaLayers = new Map<string, Konva.Layer>();
  private transformer: Konva.Transformer | null = null;
  private brushCursorRing: Konva.Circle | null = null;

  private layers: CanvasLayer[] = createDefaultLayers();
  private activeLayerId: string | null = BUILTIN_LAYER_IDS.defaultBrush;
  private lastBaseImage: HTMLImageElement | null = null;
  private lastInpaintImage: HTMLImageElement | null = null;
  private lastBubbles: RenderedBubblePayload[] = [];

  private callbacks: RenderDriverCallbacks = {};
  private imageWidth = 960;
  private imageHeight = 1360;
  private selectedBubbleId: string | null = null;
  private toolMode: CanvasToolMode = 'select';

  private brushConfig: BrushConfig = {
    mode: 'white',
    size: 24,
    opacity: 1,
    screentoneSpacing: 8,
  };
  private screentoneTile: HTMLCanvasElement | null = null;

  private bubbleOverlayGroups = new Map<string, Konva.Group>();
  private activeInteractingId: string | null = null;
  private pendingLiveBoxRaf: number | null = null;
  private draftRect: Konva.Rect | null = null;
  private drawStartPoint: { x: number; y: number } | null = null;

  // Live freehand brush drawing state
  private isPaintingBrush = false;
  private paintingLayerId: string | null = null;
  private activeStrokePoints: number[] = [];
  private activeStrokeNode: Konva.Shape | null = null;

  // Quick temporary pan state (Space + drag or Middle Mouse Button drag)
  private isSpacePanHeld = false;
  private isTempPanning = false;
  private panLastClientPos: { x: number; y: number } | null = null;
  private containerEl: HTMLDivElement | null = null;

  private readonly handlePreventMiddleClick = (e: MouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
    }
  };

  private readonly handleWindowPanMove = (e: MouseEvent) => {
    if (!this.isTempPanning || !this.stage || !this.panLastClientPos) return;
    const dx = e.clientX - this.panLastClientPos.x;
    const dy = e.clientY - this.panLastClientPos.y;
    this.panLastClientPos = { x: e.clientX, y: e.clientY };

    this.stage.position({
      x: this.stage.x() + dx,
      y: this.stage.y() + dy,
    });
    this.stage.batchDraw();
    this.callbacks.onViewportChange?.(this.getViewport());
  };

  private readonly handleWindowPanUp = () => {
    if (!this.isTempPanning) return;
    this.isTempPanning = false;
    this.panLastClientPos = null;
    window.removeEventListener('mousemove', this.handleWindowPanMove);
    window.removeEventListener('mouseup', this.handleWindowPanUp);
    this.updateContainerCursor();
  };

  private updateContainerCursor(): void {
    if (!this.stage) return;
    const container = this.stage.container();
    if (this.isTempPanning) {
      container.style.cursor = 'grabbing';
    } else if (this.isSpacePanHeld || this.toolMode === 'pan') {
      container.style.cursor = 'grab';
    } else if (this.toolMode === 'draw-bubble') {
      container.style.cursor = 'crosshair';
    } else if (this.toolMode === 'brush') {
      const target = resolveTargetBrushLayer(this.layers, this.activeLayerId);
      container.style.cursor = !target || target.locked ? 'not-allowed' : 'none';
    } else {
      container.style.cursor = 'default';
    }
  }

  private getGuidesLayer(): Konva.Layer | null {
    const guidesSpec = this.layers.find((l) => l.kind === 'guides');
    return guidesSpec ? (this.konvaLayers.get(guidesSpec.id) ?? null) : null;
  }

  private getLayerByKind(kind: CanvasLayer['kind']): Konva.Layer | null {
    const spec = this.layers.find((l) => l.kind === kind);
    return spec ? (this.konvaLayers.get(spec.id) ?? null) : null;
  }

  mount(container: unknown, callbacks?: RenderDriverCallbacks): void {
    const el = container as HTMLDivElement;
    this.containerEl = el;
    this.callbacks = callbacks ?? {};
    this.screentoneTile = createScreentoneTile(this.brushConfig.screentoneSpacing ?? 8);
    el.addEventListener('mousedown', this.handlePreventMiddleClick);
    el.addEventListener('auxclick', this.handlePreventMiddleClick);

    const rect = el.getBoundingClientRect();
    const stageWidth = Math.max(320, rect.width || 800);
    const stageHeight = Math.max(320, rect.height || 640);

    this.stage = new Konva.Stage({
      container: el,
      width: stageWidth,
      height: stageHeight,
      draggable: false,
    });

    this.transformer = new Konva.Transformer({
      rotateEnabled: true,
      keepRatio: false,
      borderStroke: '#818cf8',
      borderStrokeWidth: 1.5,
      anchorStroke: '#4f46e5',
      anchorFill: '#ffffff',
      anchorSize: 8,
      anchorCornerRadius: 2,
      boundBoxFunc: (oldBox, newBox) => {
        if (Math.abs(newBox.width) < 24 || Math.abs(newBox.height) < 18) {
          return oldBox;
        }
        return newBox;
      },
    });

    this.brushCursorRing = new Konva.Circle({
      x: -999,
      y: -999,
      radius: this.brushConfig.size / 2,
      stroke: '#6366f1',
      strokeWidth: 1.5,
      dash: [4, 3],
      listening: false,
      visible: false,
    });

    this.syncKonvaLayers();
    this.bindStageEvents();
  }

  private syncKonvaLayers(): void {
    if (!this.stage) return;

    const validIds = new Set(this.layers.map((l) => l.id));

    // Destroy removed custom layers
    for (const [id, kLayer] of this.konvaLayers.entries()) {
      if (!validIds.has(id)) {
        kLayer.destroy();
        this.konvaLayers.delete(id);
      }
    }

    // Create missing Konva layers & apply properties + zIndex
    this.layers.forEach((spec, idx) => {
      let kLayer = this.konvaLayers.get(spec.id);
      if (!kLayer) {
        kLayer = new Konva.Layer({ listening: spec.kind === 'guides' });
        this.stage!.add(kLayer);
        this.konvaLayers.set(spec.id, kLayer);
      }

      kLayer.visible(spec.visible);
      kLayer.opacity(spec.opacity);
      kLayer.listening(spec.kind === 'guides');
      kLayer.zIndex(idx);

      if (spec.kind === 'brush') {
        kLayer.clip({ x: 0, y: 0, width: this.imageWidth, height: this.imageHeight });
      }
    });

    // Ensure transformer & brush cursor ring live on the Guides layer
    const guidesLayer = this.getGuidesLayer();
    if (guidesLayer) {
      if (this.transformer && this.transformer.getLayer() !== guidesLayer) {
        guidesLayer.add(this.transformer);
      }
      if (this.brushCursorRing && this.brushCursorRing.getLayer() !== guidesLayer) {
        guidesLayer.add(this.brushCursorRing);
      }
    }

    this.redrawAllBrushLayers();
    this.stage.batchDraw();
  }

  private createStrokeShape(
    points: number[],
    mode: BrushMode,
    size: number,
    opacity: number,
  ): Konva.Shape {
    const tile = this.screentoneTile;
    return new Konva.Shape({
      listening: false,
      opacity,
      sceneFunc: (ctx) => {
        if (points.length < 2) return;
        const nativeCtx = ctx._context;
        nativeCtx.save();
        nativeCtx.lineCap = 'round';
        nativeCtx.lineJoin = 'round';
        nativeCtx.lineWidth = size;

        if (mode === 'screentone' && tile) {
          const pattern = nativeCtx.createPattern(tile, 'repeat');
          nativeCtx.strokeStyle = pattern ?? '#e4e4e7';
        } else {
          nativeCtx.strokeStyle = mode === 'black' ? '#09090b' : '#ffffff';
        }

        nativeCtx.beginPath();
        nativeCtx.moveTo(points[0], points[1]);
        if (points.length === 2) {
          nativeCtx.lineTo(points[0] + 0.1, points[1] + 0.1);
        } else {
          for (let i = 2; i < points.length; i += 2) {
            nativeCtx.lineTo(points[i], points[i + 1]);
          }
        }
        nativeCtx.stroke();
        nativeCtx.restore();
      },
    });
  }

  private redrawAllBrushLayers(): void {
    for (const spec of this.layers) {
      if (spec.kind !== 'brush') continue;
      const kLayer = this.konvaLayers.get(spec.id);
      if (!kLayer) continue;

      kLayer.destroyChildren();
      for (const stroke of spec.strokes ?? []) {
        kLayer.add(
          this.createStrokeShape(stroke.points, stroke.mode, stroke.size, stroke.opacity),
        );
      }

      if (this.isPaintingBrush && this.paintingLayerId === spec.id && this.activeStrokeNode) {
        kLayer.add(this.activeStrokeNode);
      }
      kLayer.batchDraw();
    }
  }

  private bindStageEvents(): void {
    if (!this.stage) return;

    this.stage.on('wheel', (evt) => {
      evt.evt.preventDefault();
      if (!this.stage) return;

      const oldScale = this.stage.scaleX();
      const pointer = this.stage.getPointerPosition();
      if (!pointer) return;

      const mousePointTo = {
        x: (pointer.x - this.stage.x()) / oldScale,
        y: (pointer.y - this.stage.y()) / oldScale,
      };

      const direction = evt.evt.deltaY > 0 ? -1 : 1;
      const scaleBy = 1.09;
      const nextScale = Math.min(
        4,
        Math.max(0.2, direction > 0 ? oldScale * scaleBy : oldScale / scaleBy),
      );

      this.stage.scale({ x: nextScale, y: nextScale });
      this.stage.position({
        x: pointer.x - mousePointTo.x * nextScale,
        y: pointer.y - mousePointTo.y * nextScale,
      });
      this.callbacks.onViewportChange?.(this.getViewport());
    });

    this.stage.on('dragend', () => {
      if (this.toolMode === 'pan') {
        this.callbacks.onViewportChange?.(this.getViewport());
      }
    });

    this.stage.on('mouseleave', () => {
      if (this.brushCursorRing) {
        this.brushCursorRing.visible(false);
        this.getGuidesLayer()?.batchDraw();
      }
      if (this.isPaintingBrush) {
        this.finishBrushStroke();
      }
    });

    this.stage.on('mousedown touchstart', (evt) => {
      if (!this.stage) return;

      const mouseEvt = evt.evt as MouseEvent;
      const isMiddleMouse = typeof mouseEvt.button === 'number' && mouseEvt.button === 1;

      if (isMiddleMouse || this.isSpacePanHeld) {
        evt.evt.preventDefault();
        this.isTempPanning = true;
        this.panLastClientPos = { x: mouseEvt.clientX, y: mouseEvt.clientY };
        this.updateContainerCursor();
        window.addEventListener('mousemove', this.handleWindowPanMove);
        window.addEventListener('mouseup', this.handleWindowPanUp);
        return;
      }

      if (this.toolMode === 'brush') {
        const targetBrushLayer = resolveTargetBrushLayer(this.layers, this.activeLayerId);
        if (!targetBrushLayer) {
          this.callbacks.onBrushBlockedByLock?.('Sin capa de Pincel (crea una con + Pincel)');
          return;
        }
        if (targetBrushLayer.locked || !targetBrushLayer.visible) {
          this.callbacks.onBrushBlockedByLock?.(targetBrushLayer.name);
          return;
        }

        const kBrushLayer = this.konvaLayers.get(targetBrushLayer.id);
        const pt = this.getRelativePointerPosition();
        if (!pt || !kBrushLayer) return;

        this.isPaintingBrush = true;
        this.paintingLayerId = targetBrushLayer.id;
        this.activeStrokePoints = [pt.x, pt.y];
        this.activeStrokeNode = this.createStrokeShape(
          this.activeStrokePoints,
          this.brushConfig.mode,
          this.brushConfig.size,
          this.brushConfig.opacity,
        );
        kBrushLayer.add(this.activeStrokeNode);
        kBrushLayer.batchDraw();
        return;
      }

      if (this.toolMode === 'draw-bubble') {
        const guidesLayer = this.getGuidesLayer();
        const pt = this.getRelativePointerPosition();
        if (!pt || !guidesLayer) return;
        this.drawStartPoint = pt;
        this.draftRect = new Konva.Rect({
          x: pt.x,
          y: pt.y,
          width: 1,
          height: 1,
          stroke: '#818cf8',
          strokeWidth: 2,
          dash: [6, 4],
          fill: 'rgba(99, 102, 241, 0.14)',
        });
        guidesLayer.add(this.draftRect);
        return;
      }

      if (evt.target === this.stage) {
        this.setSelectedBubble(null);
        this.callbacks.onSelectBubble?.(null);
      }
    });

    this.stage.on('mousemove touchmove', () => {
      const pt = this.getRelativePointerPosition();
      const guidesLayer = this.getGuidesLayer();

      if (this.toolMode === 'brush' && this.brushCursorRing && pt) {
        const target = resolveTargetBrushLayer(this.layers, this.activeLayerId);
        const canPaint = Boolean(target && !target.locked && target.visible);
        if (canPaint) {
          this.brushCursorRing.position({ x: pt.x, y: pt.y });
          this.brushCursorRing.radius(this.brushConfig.size / 2);
          this.brushCursorRing.stroke(
            this.brushConfig.mode === 'black'
              ? '#f59e0b'
              : this.brushConfig.mode === 'screentone'
                ? '#10b981'
                : '#6366f1',
          );
          this.brushCursorRing.visible(true);
          this.brushCursorRing.moveToTop();
        } else {
          this.brushCursorRing.visible(false);
        }
        guidesLayer?.batchDraw();
      }

      if (this.toolMode === 'brush' && this.isPaintingBrush && pt && this.paintingLayerId) {
        const len = this.activeStrokePoints.length;
        const lastX = this.activeStrokePoints[len - 2];
        const lastY = this.activeStrokePoints[len - 1];
        if (Math.hypot(pt.x - lastX, pt.y - lastY) >= 1.5) {
          this.activeStrokePoints.push(pt.x, pt.y);
          this.konvaLayers.get(this.paintingLayerId)?.batchDraw();
        }
        return;
      }

      if (this.toolMode !== 'draw-bubble' || !this.drawStartPoint || !this.draftRect || !pt) return;

      const x = Math.min(this.drawStartPoint.x, pt.x);
      const y = Math.min(this.drawStartPoint.y, pt.y);
      const width = Math.abs(pt.x - this.drawStartPoint.x);
      const height = Math.abs(pt.y - this.drawStartPoint.y);
      this.draftRect.setAttrs({ x, y, width, height });
      guidesLayer?.batchDraw();
    });

    this.stage.on('mouseup touchend', () => {
      if (this.toolMode === 'brush' && this.isPaintingBrush) {
        this.finishBrushStroke();
        return;
      }

      if (this.toolMode !== 'draw-bubble' || !this.drawStartPoint || !this.draftRect) return;

      const box: BoundingBox = {
        x: Math.round(this.draftRect.x()),
        y: Math.round(this.draftRect.y()),
        width: Math.round(this.draftRect.width()),
        height: Math.round(this.draftRect.height()),
      };

      this.draftRect.destroy();
      this.draftRect = null;
      this.drawStartPoint = null;
      this.getGuidesLayer()?.batchDraw();

      if (box.width >= 24 && box.height >= 18) {
        this.callbacks.onCreateBubbleBox?.(box);
      }
    });
  }

  private finishBrushStroke(): void {
    this.isPaintingBrush = false;
    const layerId = this.paintingLayerId;
    this.paintingLayerId = null;
    const points = [...this.activeStrokePoints];
    this.activeStrokePoints = [];
    this.activeStrokeNode?.destroy();
    this.activeStrokeNode = null;

    if (points.length >= 2 && layerId) {
      const stroke: BrushStroke = {
        id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        mode: this.brushConfig.mode,
        size: this.brushConfig.size,
        opacity: this.brushConfig.opacity,
        points,
      };
      this.callbacks.onAddBrushStroke?.(stroke, layerId);
    }
  }

  private getRelativePointerPosition(): { x: number; y: number } | null {
    if (!this.stage) return null;
    const transform = this.stage.getAbsoluteTransform().copy();
    transform.invert();
    const pos = this.stage.getPointerPosition();
    if (!pos) return null;
    return transform.point(pos);
  }

  dispose(): void {
    if (this.pendingLiveBoxRaf !== null) {
      window.cancelAnimationFrame(this.pendingLiveBoxRaf);
      this.pendingLiveBoxRaf = null;
    }
    window.removeEventListener('mousemove', this.handleWindowPanMove);
    window.removeEventListener('mouseup', this.handleWindowPanUp);
    this.containerEl?.removeEventListener('mousedown', this.handlePreventMiddleClick);
    this.containerEl?.removeEventListener('auxclick', this.handlePreventMiddleClick);
    this.containerEl = null;
    this.bubbleOverlayGroups.clear();
    this.konvaLayers.clear();
    this.stage?.destroy();
    this.stage = null;
  }

  resize(width: number, height: number): void {
    if (!this.stage) return;
    this.stage.size({ width: Math.max(200, width), height: Math.max(200, height) });
    this.stage.batchDraw();
  }

  async setBaseImage(imageSource: unknown, width: number, height: number): Promise<void> {
    const img = imageSource as HTMLImageElement;
    this.lastBaseImage = img;
    this.imageWidth = width;
    this.imageHeight = height;

    const baseLayer = this.getLayerByKind('base');
    if (!baseLayer) return;

    baseLayer.destroyChildren();
    baseLayer.add(
      new Konva.Rect({
        x: 0,
        y: 0,
        width,
        height,
        fill: '#ffffff',
        shadowColor: 'rgba(0,0,0,0.45)',
        shadowBlur: 28,
        shadowOffsetY: 12,
      }),
    );
    baseLayer.add(
      new Konva.Image({
        x: 0,
        y: 0,
        width,
        height,
        image: img,
      }),
    );
    baseLayer.batchDraw();

    // Update clip rectangle on all brush layers to match new page size
    for (const spec of this.layers) {
      if (spec.kind === 'brush') {
        this.konvaLayers.get(spec.id)?.clip({ x: 0, y: 0, width, height });
      }
    }
  }

  async setInpaintedLayer(imageSource: unknown | null): Promise<void> {
    this.lastInpaintImage = (imageSource as HTMLImageElement | null) ?? null;
    const inpaintLayer = this.getLayerByKind('inpaint');
    if (!inpaintLayer) return;

    inpaintLayer.destroyChildren();
    if (this.lastInpaintImage) {
      inpaintLayer.add(
        new Konva.Image({
          x: 0,
          y: 0,
          width: this.imageWidth,
          height: this.imageHeight,
          image: this.lastInpaintImage,
        }),
      );
    }
    inpaintLayer.batchDraw();
  }

  setLayers(layers: CanvasLayer[], activeLayerId: string | null): void {
    this.layers = layers;
    this.activeLayerId = activeLayerId;
    this.syncKonvaLayers();
    this.updateContainerCursor();

    // Re-render bubbles so custom free-text layers and lock states stay synced immediately
    if (this.lastBubbles.length > 0) {
      this.renderBubbles(this.lastBubbles);
    }

    // Re-bind base/inpaint images if layers were just initialized
    const baseLayer = this.getLayerByKind('base');
    if (baseLayer && baseLayer.getChildren().length === 0 && this.lastBaseImage) {
      void this.setBaseImage(this.lastBaseImage, this.imageWidth, this.imageHeight);
    }
    const inpaintLayer = this.getLayerByKind('inpaint');
    if (inpaintLayer && inpaintLayer.getChildren().length === 0 && this.lastInpaintImage) {
      void this.setInpaintedLayer(this.lastInpaintImage);
    }
  }

  setBrushConfig(config: BrushConfig): void {
    const spacingChanged = config.screentoneSpacing !== this.brushConfig.screentoneSpacing;
    this.brushConfig = { ...config };
    if (spacingChanged && typeof document !== 'undefined') {
      this.screentoneTile = createScreentoneTile(config.screentoneSpacing ?? 8);
    }
    if (this.brushCursorRing) {
      this.brushCursorRing.radius(config.size / 2);
      this.getGuidesLayer()?.batchDraw();
    }
  }

  renderBrushStrokes(strokes: BrushStroke[]): void {
    // Backwards-compatible helper: maps strokes onto default brush layer if needed
    const target = resolveTargetBrushLayer(this.layers, this.activeLayerId);
    if (!target) return;
    target.strokes = strokes;
    this.redrawAllBrushLayers();
  }

  renderBubbles(items: RenderedBubblePayload[]): void {
    this.lastBubbles = items;
    const guidesLayer = this.getGuidesLayer();
    const defaultTypesetLayer = this.getLayerByKind('typesetting');
    if (!guidesLayer || !defaultTypesetLayer || !this.transformer) return;

    // Clear typesetting and all custom free-text layers before re-rendering text nodes
    for (const spec of this.layers) {
      if (spec.kind === 'typesetting' || spec.kind === 'free-text') {
        this.konvaLayers.get(spec.id)?.destroyChildren();
      }
    }

    for (const [id, group] of this.bubbleOverlayGroups.entries()) {
      if (id === this.activeInteractingId) continue;
      group.destroy();
      this.bubbleOverlayGroups.delete(id);
    }

    const layerMap = new Map(this.layers.map((l) => [l.id, l]));
    const defaultTypesetSpec = this.layers.find((l) => l.kind === 'typesetting');

    for (const item of items) {
      const { bubble, style, resolvedFontFamily, layout, paintFallbackCleanFill } = item;
      if (bubble.visible === false) continue;

      // Determine target Konva layer for this bubble (custom free-text layer or built-in typesetting)
      const assignedSpec =
        bubble.layerId && layerMap.get(bubble.layerId)?.kind === 'free-text'
          ? layerMap.get(bubble.layerId)!
          : defaultTypesetSpec;
      const targetTextLayer =
        (assignedSpec ? this.konvaLayers.get(assignedSpec.id) : null) ?? defaultTypesetLayer;

      const isLayerLocked = Boolean(assignedSpec?.locked);
      const isLayerVisible = assignedSpec ? assignedSpec.visible : true;

      const { x, y, width, height, rotation = 0 } = bubble.bbox;

      // 1. Text / Typesetting Node on its assigned layer
      const textGroup = new Konva.Group({
        x,
        y,
        rotation,
        listening: false,
      });

      if (paintFallbackCleanFill) {
        const fillColor =
          bubble.cleanFillColor ??
          (this.lastBaseImage
            ? sampleBalloonFillColorFromImage(this.lastBaseImage, bubble.bbox, bubble.shape)
            : '#fbfbfb');
        if (bubble.shape === 'rectangle' || bubble.shape === 'caption') {
          textGroup.add(
            new Konva.Rect({
              x: width * 0.03,
              y: height * 0.03,
              width: width * 0.94,
              height: height * 0.94,
              fill: fillColor,
            }),
          );
        } else {
          const factor = bubble.shape === 'spiky' ? 0.38 : 0.46;
          textGroup.add(
            new Konva.Ellipse({
              x: width / 2,
              y: height / 2,
              radiusX: width * factor,
              radiusY: height * factor,
              fill: fillColor,
            }),
          );
        }
      }

      const fontStyleStr = [
        style.font.style === 'italic' ? 'italic' : '',
        (style.font.weight ?? 400) >= 600 ? 'bold' : '',
      ]
        .filter(Boolean)
        .join(' ');

      if (bubble.translatedText.trim().length > 0) {
        const fontStack = buildCanvasFontStack(resolvedFontFamily, style.font.fallbacks);
        const textNode = new Konva.Text({
          text: layout.lines.join('\n'),
          fontFamily: fontStack,
          fontSize: layout.fontSize,
          fontStyle: fontStyleStr || 'normal',
          lineHeight: style.lineHeight,
          letterSpacing: style.letterSpacing,
          align: style.textAlign,
          stroke: style.strokeColor,
          strokeWidth: style.strokeWidth ?? 0,
          fillAfterStrokeEnabled: true,
          wrap: 'none',
        });

        // Measure Konva's own natural line width BEFORE setting fixed `width` so Konva._setTextData
        // can NEVER split or truncate the last character ("SIDO", "Chapter 77") even if a fallback font is wider.
        const konvaNaturalWidth = textNode.width();
        const textGeom = computeKonvaTextBoxGeometry(
          bubble.bbox,
          layout,
          style.textAlign,
          style.strokeWidth ?? 0,
          konvaNaturalWidth,
        );
        const fillAttrs = buildTextGradientAttrs(
          style.fillGradient,
          textGeom.width,
          textGeom.gradientHeight,
          style.fill,
        );

        textNode.setAttrs({
          x: textGeom.x,
          y: textGeom.y,
          width: textGeom.width,
          ...fillAttrs,
        });
        textGroup.add(textNode);
      }

      targetTextLayer.add(textGroup);

      // Skip interactive overlay when its owning text layer is hidden
      if (!isLayerVisible) continue;

      const badgeLabel = `${style.label.toUpperCase()} · ${layout.fontSize}px${layout.overflow ? ' !' : ''}`;

      if (bubble.id === this.activeInteractingId) {
        const liveGroup = this.bubbleOverlayGroups.get(bubble.id);
        const liveBadgeText = liveGroup?.findOne<Konva.Text>('.bubble-badge-text');
        const liveBadgeBg = liveGroup?.findOne<Konva.Rect>('.bubble-badge-bg');
        if (liveBadgeText) liveBadgeText.text(badgeLabel);
        if (liveBadgeBg) {
          liveBadgeBg.width(Math.max(76, badgeLabel.length * 6.2 + 12));
          liveBadgeBg.fill(layout.overflow ? '#e11d48' : (ROLE_COLORS[bubble.role] ?? '#6366f1'));
        }
        continue;
      }

      const accent = ROLE_COLORS[bubble.role] ?? '#6366f1';
      const isSelected = bubble.id === this.selectedBubbleId;
      const locked = Boolean(bubble.locked || isLayerLocked);

      const overlayGroup = new Konva.Group({
        id: bubble.id,
        x,
        y,
        width,
        height,
        rotation,
        draggable: !locked && this.toolMode === 'select' && !this.isSpacePanHeld,
        listening: this.toolMode === 'select',
      });
      overlayGroup.setAttr('baseWidth', width);
      overlayGroup.setAttr('baseHeight', height);
      overlayGroup.setAttr('isLocked', locked);

      const outline =
        bubble.shape === 'rectangle' || bubble.shape === 'caption'
          ? new Konva.Rect({
              x: 0,
              y: 0,
              width,
              height,
              stroke: layout.overflow ? '#f43f5e' : accent,
              strokeWidth: isSelected ? 2.5 : 1.5,
              dash: isSelected ? undefined : [6, 4],
              fill: isSelected ? 'rgba(99, 102, 241, 0.08)' : 'rgba(99, 102, 241, 0.02)',
            })
          : new Konva.Ellipse({
              x: width / 2,
              y: height / 2,
              radiusX: width / 2,
              radiusY: height / 2,
              stroke: layout.overflow ? '#f43f5e' : accent,
              strokeWidth: isSelected ? 2.5 : 1.5,
              dash: isSelected ? undefined : [6, 4],
              fill: isSelected ? 'rgba(99, 102, 241, 0.08)' : 'rgba(99, 102, 241, 0.02)',
            });

      overlayGroup.add(outline);
      overlayGroup.add(
        new Konva.Rect({
          name: 'bubble-badge-bg',
          x: 0,
          y: -20,
          width: Math.max(76, badgeLabel.length * 6.2 + 12),
          height: 18,
          cornerRadius: 4,
          fill: layout.overflow ? '#e11d48' : accent,
          opacity: isSelected ? 0.96 : 0.78,
        }),
      );
      overlayGroup.add(
        new Konva.Text({
          name: 'bubble-badge-text',
          x: 6,
          y: -16,
          text: badgeLabel,
          fontSize: 10,
          fontStyle: 'bold',
          fontFamily: 'system-ui, sans-serif',
          fill: '#ffffff',
          listening: false,
        }),
      );

      const emitLiveBox = () => {
        if (this.pendingLiveBoxRaf !== null) return;
        this.pendingLiveBoxRaf = window.requestAnimationFrame(() => {
          this.pendingLiveBoxRaf = null;
          const bw = Number(overlayGroup.getAttr('baseWidth') ?? width);
          const bh = Number(overlayGroup.getAttr('baseHeight') ?? height);
          const nextW = Math.max(24, Math.round(bw * overlayGroup.scaleX()));
          const nextH = Math.max(18, Math.round(bh * overlayGroup.scaleY()));
          this.callbacks.onUpdateBubbleBox?.(bubble.id, {
            x: Math.round(overlayGroup.x()),
            y: Math.round(overlayGroup.y()),
            width: nextW,
            height: nextH,
            rotation: Math.round(overlayGroup.rotation()),
          });
        });
      };

      overlayGroup.on('mousedown touchstart', (evt) => {
        const mouseEvt = evt.evt as MouseEvent;
        if (
          this.toolMode !== 'select' ||
          this.isSpacePanHeld ||
          (typeof mouseEvt.button === 'number' && mouseEvt.button === 1)
        ) {
          return;
        }
        evt.cancelBubble = true;
        this.setSelectedBubble(bubble.id);
        this.callbacks.onSelectBubble?.(bubble.id);
      });

      overlayGroup.on('dragstart', () => {
        this.activeInteractingId = bubble.id;
      });
      overlayGroup.on('dragmove', emitLiveBox);
      overlayGroup.on('dragend', () => {
        if (this.pendingLiveBoxRaf !== null) {
          window.cancelAnimationFrame(this.pendingLiveBoxRaf);
          this.pendingLiveBoxRaf = null;
        }
        this.activeInteractingId = null;
        const bw = Number(overlayGroup.getAttr('baseWidth') ?? width);
        const bh = Number(overlayGroup.getAttr('baseHeight') ?? height);
        this.callbacks.onUpdateBubbleBox?.(bubble.id, {
          x: Math.round(overlayGroup.x()),
          y: Math.round(overlayGroup.y()),
          width: Math.round(bw),
          height: Math.round(bh),
          rotation: Math.round(overlayGroup.rotation()),
        });
      });

      overlayGroup.on('transformstart', () => {
        this.activeInteractingId = bubble.id;
      });
      overlayGroup.on('transform', emitLiveBox);
      overlayGroup.on('transformend', () => {
        if (this.pendingLiveBoxRaf !== null) {
          window.cancelAnimationFrame(this.pendingLiveBoxRaf);
          this.pendingLiveBoxRaf = null;
        }
        this.activeInteractingId = null;
        const bw = Number(overlayGroup.getAttr('baseWidth') ?? width);
        const bh = Number(overlayGroup.getAttr('baseHeight') ?? height);
        const nextWidth = Math.max(24, Math.round(bw * overlayGroup.scaleX()));
        const nextHeight = Math.max(18, Math.round(bh * overlayGroup.scaleY()));
        overlayGroup.scale({ x: 1, y: 1 });

        this.callbacks.onUpdateBubbleBox?.(bubble.id, {
          x: Math.round(overlayGroup.x()),
          y: Math.round(overlayGroup.y()),
          width: nextWidth,
          height: nextHeight,
          rotation: Math.round(overlayGroup.rotation()),
        });
      });

      guidesLayer.add(overlayGroup);
      this.bubbleOverlayGroups.set(bubble.id, overlayGroup);
    }

    this.syncTransformerAttachment();

    for (const spec of this.layers) {
      if (spec.kind === 'typesetting' || spec.kind === 'free-text' || spec.kind === 'guides') {
        this.konvaLayers.get(spec.id)?.batchDraw();
      }
    }
  }

  private syncTransformerAttachment(): void {
    const guidesLayer = this.getGuidesLayer();
    if (!this.transformer || !guidesLayer) return;
    if (!this.selectedBubbleId || this.toolMode !== 'select') {
      this.transformer.nodes([]);
    } else {
      const node = this.bubbleOverlayGroups.get(this.selectedBubbleId);
      const isLocked = Boolean(node?.getAttr('isLocked'));
      this.transformer.nodes(node && !isLocked ? [node] : []);
      this.transformer.moveToTop();
    }
    guidesLayer.batchDraw();
  }

  setSelectedBubble(bubbleId: string | null): void {
    this.selectedBubbleId = bubbleId;
    this.syncTransformerAttachment();
  }

  setTemporaryPan(active: boolean): void {
    if (this.isSpacePanHeld === active) return;
    this.isSpacePanHeld = active;
    if (active && this.brushCursorRing) {
      this.brushCursorRing.visible(false);
      this.getGuidesLayer()?.batchDraw();
    }
    for (const group of this.bubbleOverlayGroups.values()) {
      const locked = Boolean(group.getAttr('isLocked'));
      group.draggable(!active && !locked && this.toolMode === 'select');
    }
    this.updateContainerCursor();
  }

  setToolMode(mode: CanvasToolMode): void {
    this.toolMode = mode;
    if (!this.stage) return;

    this.stage.draggable(mode === 'pan');
    this.updateContainerCursor();

    if (mode !== 'brush' && this.brushCursorRing) {
      this.brushCursorRing.visible(false);
    }

    for (const group of this.bubbleOverlayGroups.values()) {
      const locked = Boolean(group.getAttr('isLocked'));
      group.draggable(!locked && mode === 'select');
      group.listening(mode === 'select');
    }

    this.syncTransformerAttachment();
  }

  setLayerVisibility(visibility: LayerVisibility): void {
    // Legacy compatibility helper
    this.layers = this.layers.map((l) => {
      if (l.kind === 'base') return { ...l, visible: visibility.baseImage };
      if (l.kind === 'inpaint') return { ...l, visible: visibility.inpainted };
      if (l.kind === 'brush') return { ...l, visible: visibility.brushLayer };
      if (l.kind === 'typesetting' || l.kind === 'free-text') {
        return { ...l, visible: visibility.typesetting };
      }
      if (l.kind === 'guides') return { ...l, visible: visibility.bubblesOverlay };
      return l;
    });
    this.syncKonvaLayers();
  }

  setViewport(viewport: Partial<ViewportState>): void {
    if (!this.stage) return;
    if (viewport.scale !== undefined) {
      const clamped = Math.min(4, Math.max(0.2, viewport.scale));
      this.stage.scale({ x: clamped, y: clamped });
    }
    if (viewport.offsetX !== undefined) this.stage.x(viewport.offsetX);
    if (viewport.offsetY !== undefined) this.stage.y(viewport.offsetY);
    this.stage.batchDraw();
    this.callbacks.onViewportChange?.(this.getViewport());
  }

  getViewport(): ViewportState {
    if (!this.stage) return { scale: 1, offsetX: 0, offsetY: 0 };
    return {
      scale: this.stage.scaleX(),
      offsetX: this.stage.x(),
      offsetY: this.stage.y(),
    };
  }

  fitToContainer(): void {
    if (!this.stage) return;
    const sw = this.stage.width();
    const sh = this.stage.height();
    const pad = 44;
    const scale = Math.min(
      1.2,
      Math.max(0.2, Math.min((sw - pad * 2) / this.imageWidth, (sh - pad * 2) / this.imageHeight)),
    );
    const offsetX = Math.round((sw - this.imageWidth * scale) / 2);
    const offsetY = Math.round((sh - this.imageHeight * scale) / 2);
    this.setViewport({ scale, offsetX, offsetY });
  }

  async exportImage(options: ExportOptions = {}): Promise<string> {
    if (!this.stage) throw new Error('Stage no inicializado');
    const prevTransform = this.getViewport();
    const guidesLayer = this.getGuidesLayer();
    const prevOverlayVisible = guidesLayer?.visible() ?? true;

    if (!options.includeOverlays) {
      guidesLayer?.visible(false);
    }

    this.stage.scale({ x: 1, y: 1 });
    this.stage.position({ x: 0, y: 0 });
    this.stage.batchDraw();

    const dataUrl = this.stage.toDataURL({
      x: 0,
      y: 0,
      width: this.imageWidth,
      height: this.imageHeight,
      pixelRatio: options.pixelRatio ?? 2,
      mimeType: options.format === 'jpeg' ? 'image/jpeg' : 'image/png',
      quality: options.quality ?? 0.94,
    });

    guidesLayer?.visible(prevOverlayVisible);
    this.setViewport(prevTransform);

    return dataUrl;
  }
}
