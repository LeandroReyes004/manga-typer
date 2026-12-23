import { describe, expect, it } from 'vitest';
import { BUILTIN_LAYER_IDS, createDefaultLayers } from '../core/types/layers';
import type { BrushStroke } from '../core/types/project-profile';
import {
  createChapterPage,
  validateChapterProjectSession,
  type ChapterProjectSession,
} from './project-session-storage';

const TINY_WEBP_DATA_URL = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('project-session-storage brush, eyedropper & clone persistence', () => {
  it('preserves white, custom-color (eyedropper) and baked clone strokes across project serialization', () => {
    const strokes: BrushStroke[] = [
      {
        id: 'stroke-white-1',
        mode: 'white',
        size: 18,
        opacity: 1,
        points: [10, 10, 40, 40],
      },
      {
        id: 'stroke-custom-1',
        mode: 'custom',
        size: 20,
        opacity: 0.9,
        color: '#d97706',
        points: [20, 20, 60, 20],
      },
      {
        id: 'stroke-clone-1',
        mode: 'clone',
        size: 24,
        opacity: 0.85,
        points: [100, 100, 130, 110],
        cloneOffset: { x: -50, y: -30 },
        clonePatch: {
          x: 86,
          y: 86,
          width: 58,
          height: 38,
          dataUrl: TINY_WEBP_DATA_URL,
        },
      },
    ];

    const page = createChapterPage('01.png', TINY_PNG_DATA_URL, {
      layers: createDefaultLayers(strokes),
    });

    const session: ChapterProjectSession = {
      version: 2,
      savedAt: '2026-12-23T12:00:00.000Z',
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages: [page],
    };

    const parsed = JSON.parse(JSON.stringify(session)) as unknown;
    const validated = validateChapterProjectSession(parsed);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const brushLayer = validated.session.pages[0].layers.find(
      (l) => l.id === BUILTIN_LAYER_IDS.defaultBrush,
    );
    expect(brushLayer?.strokes).toHaveLength(3);
    expect(brushLayer?.strokes?.[1]).toMatchObject({
      id: 'stroke-custom-1',
      mode: 'custom',
      color: '#d97706',
    });
    expect(brushLayer?.strokes?.[2]).toMatchObject({
      id: 'stroke-clone-1',
      mode: 'clone',
      cloneOffset: { x: -50, y: -30 },
      clonePatch: {
        x: 86,
        y: 86,
        width: 58,
        height: 38,
        dataUrl: TINY_WEBP_DATA_URL,
      },
    });
  });

  it('drops malformed custom or clone strokes while keeping valid ones', () => {
    const rawSession = {
      version: 2,
      savedAt: '2026-12-23T12:00:00.000Z',
      profileId: 'shonen-action',
      activePageIndex: 0,
      pages: [
        {
          id: 'p1',
          fileName: '01.png',
          rawImage: TINY_PNG_DATA_URL,
          inpaintedImage: null,
          balloons: [],
          activeLayerId: BUILTIN_LAYER_IDS.defaultBrush,
          layers: createDefaultLayers([
            {
              id: 'ok-white',
              mode: 'white',
              size: 12,
              opacity: 1,
              points: [1, 1, 5, 5],
            },
            {
              id: 'bad-custom-no-color',
              mode: 'custom',
              size: 12,
              opacity: 1,
              points: [1, 1, 5, 5],
            },
            {
              id: 'bad-clone-no-patch',
              mode: 'clone',
              size: 20,
              opacity: 1,
              points: [10, 10, 20, 20],
            },
            {
              id: 'bad-clone-non-image-url',
              mode: 'clone',
              size: 20,
              opacity: 1,
              points: [10, 10, 20, 20],
              clonePatch: {
                x: 0,
                y: 0,
                width: 20,
                height: 20,
                dataUrl: 'javascript:alert(1)',
              },
            },
          ]),
        },
      ],
    };

    const validated = validateChapterProjectSession(rawSession);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const brushLayer = validated.session.pages[0].layers.find(
      (l) => l.id === BUILTIN_LAYER_IDS.defaultBrush,
    );
    expect(brushLayer?.strokes?.map((s) => s.id)).toEqual(['ok-white']);
  });
});
