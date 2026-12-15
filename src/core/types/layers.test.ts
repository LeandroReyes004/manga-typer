import { describe, expect, it } from 'vitest';
import {
  BUILTIN_LAYER_IDS,
  createCustomLayer,
  createDefaultLayers,
  insertCustomLayer,
  moveLayerOrder,
  patchLayer,
  removeCustomLayer,
  resolveTargetBrushLayer,
} from './layers';

describe('dynamic layers pure core helpers', () => {
  it('creates default stack in bottom-to-top z-order', () => {
    const layers = createDefaultLayers();
    expect(layers.map((l) => l.kind)).toEqual([
      'base',
      'inpaint',
      'brush',
      'typesetting',
      'guides',
    ]);
  });

  it('inserts brush layers below typesetting and free-text layers below guides', () => {
    let layers = createDefaultLayers();
    const brush2 = createCustomLayer('brush', layers);
    layers = insertCustomLayer(layers, brush2);

    const sfxLayer = createCustomLayer('free-text', layers);
    layers = insertCustomLayer(layers, sfxLayer);

    expect(layers.indexOf(brush2)).toBeLessThan(
      layers.findIndex((l) => l.kind === 'typesetting'),
    );
    expect(layers.indexOf(sfxLayer)).toBeGreaterThan(
      layers.findIndex((l) => l.kind === 'typesetting'),
    );
    expect(layers.indexOf(sfxLayer)).toBeLessThan(
      layers.findIndex((l) => l.kind === 'guides'),
    );
  });

  it('reorders layers up and down and protects built-in layers from deletion', () => {
    let layers = createDefaultLayers();
    const sfxLayer = createCustomLayer('free-text', layers);
    layers = insertCustomLayer(layers, sfxLayer);

    const movedDown = moveLayerOrder(layers, sfxLayer.id, 'down');
    expect(movedDown.findIndex((l) => l.id === sfxLayer.id)).toBe(
      layers.findIndex((l) => l.id === sfxLayer.id) - 1,
    );

    // Built-in base layer cannot be deleted
    const afterAttemptBase = removeCustomLayer(movedDown, BUILTIN_LAYER_IDS.base);
    expect(afterAttemptBase.length).toBe(movedDown.length);

    // Custom layer can be deleted
    const afterDeleteCustom = removeCustomLayer(movedDown, sfxLayer.id);
    expect(afterDeleteCustom.length).toBe(movedDown.length - 1);
  });

  it('clamps opacity and resolves target brush layer cleanly', () => {
    let layers = createDefaultLayers();
    layers = patchLayer(layers, BUILTIN_LAYER_IDS.defaultBrush, {
      opacity: 1.5,
      locked: true,
      name: 'Redraw Sombras',
    });

    const target = resolveTargetBrushLayer(layers, BUILTIN_LAYER_IDS.defaultBrush);
    expect(target?.opacity).toBe(1);
    expect(target?.locked).toBe(true);
    expect(target?.name).toBe('Redraw Sombras');
  });
});
