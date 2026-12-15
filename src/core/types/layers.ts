import type { BrushStroke } from './project-profile';

export type CanvasLayerKind =
  | 'base'
  | 'inpaint'
  | 'brush'
  | 'typesetting'
  | 'free-text'
  | 'guides';

export interface CanvasLayer {
  id: string;
  name: string;
  kind: CanvasLayerKind;
  /** Built-in layers (base, inpaint, typesetting, guides) cannot be deleted */
  builtIn: boolean;
  visible: boolean;
  locked: boolean;
  /** Opacity between 0 and 1 */
  opacity: number;
  /** Raster brush strokes owned by this layer (for kind === 'brush') */
  strokes?: BrushStroke[];
}

export const BUILTIN_LAYER_IDS = {
  base: 'layer-base',
  inpaint: 'layer-inpaint',
  defaultBrush: 'layer-brush-1',
  typesetting: 'layer-typesetting',
  guides: 'layer-guides',
} as const;

/**
 * Creates the default ordered layer stack (index 0 = bottom-most, last index = top-most).
 */
export function createDefaultLayers(initialStrokes: BrushStroke[] = []): CanvasLayer[] {
  return [
    {
      id: BUILTIN_LAYER_IDS.base,
      name: 'Página Raw',
      kind: 'base',
      builtIn: true,
      visible: true,
      locked: true,
      opacity: 1,
    },
    {
      id: BUILTIN_LAYER_IDS.inpaint,
      name: 'Inpainting (LaMa / Auto)',
      kind: 'inpaint',
      builtIn: true,
      visible: true,
      locked: false,
      opacity: 1,
    },
    {
      id: BUILTIN_LAYER_IDS.defaultBrush,
      name: 'Pincel / Redraw 1',
      kind: 'brush',
      builtIn: false,
      visible: true,
      locked: false,
      opacity: 1,
      strokes: [...initialStrokes],
    },
    {
      id: BUILTIN_LAYER_IDS.typesetting,
      name: 'Typesetting',
      kind: 'typesetting',
      builtIn: true,
      visible: true,
      locked: false,
      opacity: 1,
    },
    {
      id: BUILTIN_LAYER_IDS.guides,
      name: 'Guías de Globos',
      kind: 'guides',
      builtIn: true,
      visible: true,
      locked: false,
      opacity: 1,
    },
  ];
}

export function createCustomLayer(
  kind: 'brush' | 'free-text',
  existingLayers: CanvasLayer[],
): CanvasLayer {
  const count = existingLayers.filter((l) => l.kind === kind).length + 1;
  const id = `layer-${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

  if (kind === 'brush') {
    return {
      id,
      name: `Pincel / Redraw ${count}`,
      kind: 'brush',
      builtIn: false,
      visible: true,
      locked: false,
      opacity: 1,
      strokes: [],
    };
  }

  return {
    id,
    name: `Texto Libre / SFX ${count}`,
    kind: 'free-text',
    builtIn: false,
    visible: true,
    locked: false,
    opacity: 1,
  };
}

/**
 * Inserts a new custom layer at a natural z-order position:
 * - Brush layers go right below Typesetting (or above the last brush layer).
 * - Free-text / SFX layers go right below Guides (above Typesetting).
 */
export function insertCustomLayer(
  layers: CanvasLayer[],
  newLayer: CanvasLayer,
): CanvasLayer[] {
  const next = [...layers];
  if (newLayer.kind === 'brush') {
    const typesetIdx = next.findIndex((l) => l.kind === 'typesetting');
    if (typesetIdx >= 0) {
      next.splice(typesetIdx, 0, newLayer);
      return next;
    }
  } else if (newLayer.kind === 'free-text') {
    const guidesIdx = next.findIndex((l) => l.kind === 'guides');
    if (guidesIdx >= 0) {
      next.splice(guidesIdx, 0, newLayer);
      return next;
    }
  }
  next.push(newLayer);
  return next;
}

/**
 * Moves a layer up (higher z-index) or down (lower z-index) within the stack.
 */
export function moveLayerOrder(
  layers: CanvasLayer[],
  layerId: string,
  direction: 'up' | 'down',
): CanvasLayer[] {
  const idx = layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return layers;

  const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
  if (targetIdx < 0 || targetIdx >= layers.length) return layers;

  const next = [...layers];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

/**
 * Deletes a custom (non-builtIn) layer cleanly.
 */
export function removeCustomLayer(
  layers: CanvasLayer[],
  layerId: string,
): CanvasLayer[] {
  const target = layers.find((l) => l.id === layerId);
  if (!target || target.builtIn) return layers;
  return layers.filter((l) => l.id !== layerId);
}

/**
 * Updates properties (name, visible, locked, opacity, strokes) of a layer.
 */
export function patchLayer(
  layers: CanvasLayer[],
  layerId: string,
  patch: Partial<Omit<CanvasLayer, 'id' | 'kind' | 'builtIn'>>,
): CanvasLayer[] {
  return layers.map((layer) => {
    if (layer.id !== layerId) return layer;
    const opacity =
      patch.opacity !== undefined
        ? Math.max(0, Math.min(1, patch.opacity))
        : layer.opacity;
    return {
      ...layer,
      ...patch,
      opacity,
    };
  });
}

/**
 * Finds the best writable brush layer for painting:
 * - Prefers activeLayerId if it is a brush layer (even if locked, so callers can warn the user).
 * - Otherwise picks the topmost brush layer in the stack.
 */
export function resolveTargetBrushLayer(
  layers: CanvasLayer[],
  activeLayerId: string | null,
): CanvasLayer | null {
  if (activeLayerId) {
    const active = layers.find((l) => l.id === activeLayerId);
    if (active && active.kind === 'brush') {
      return active;
    }
  }
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    if (layers[i].kind === 'brush') {
      return layers[i];
    }
  }
  return null;
}

export function getAllBrushStrokes(layers: CanvasLayer[]): BrushStroke[] {
  const out: BrushStroke[] = [];
  for (const layer of layers) {
    if (layer.kind === 'brush' && layer.strokes?.length) {
      out.push(...layer.strokes);
    }
  }
  return out;
}
