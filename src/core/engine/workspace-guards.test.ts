import { describe, expect, it } from 'vitest';
import { createDefaultLayers } from '../types/layers';
import type { MangaBubble } from '../types/project-profile';
import {
  assessChapterReplaceRisk,
  computeFitToWidthViewport,
  inspectScriptImportImpact,
  type WorkspaceGuardPage,
} from './workspace-guards';

function makeBubble(id: string): MangaBubble {
  return {
    id,
    bbox: { x: 10, y: 10, width: 100, height: 50 },
    shape: 'ellipse',
    role: 'dialogue',
    sourceText: 'Hello',
    translatedText: 'Hola',
  };
}

describe('workspace-guards & fit-to-width', () => {
  it('asks for confirmation when replacing ANY chapter with user pages, even with 0 bubbles', () => {
    const emptyOwnChapter: WorkspaceGuardPage[] = [
      {
        id: 'p1',
        fileName: '01.jpg',
        isSamplePage: false,
        balloons: [],
        inpaintedImage: null,
        layers: createDefaultLayers(),
      },
    ];

    const risk = assessChapterReplaceRisk(emptyOwnChapter);
    expect(risk.shouldConfirm).toBe(true);
    expect(risk.ownPageCount).toBe(1);
    expect(risk.totalBubbles).toBe(0);
  });

  it('does not prompt for an untouched Demo page, but DOES prompt if the Demo page was edited', () => {
    const untouchedDemo: WorkspaceGuardPage[] = [
      {
        id: 'demo-1',
        fileName: 'demo-manga-01.png',
        isSamplePage: true,
        balloons: [],
        inpaintedImage: null,
        layers: createDefaultLayers(),
      },
    ];
    expect(assessChapterReplaceRisk(untouchedDemo).shouldConfirm).toBe(false);

    const editedDemo: WorkspaceGuardPage[] = [
      {
        ...untouchedDemo[0],
        balloons: [makeBubble('b1')],
      },
    ];
    expect(assessChapterReplaceRisk(editedDemo).shouldConfirm).toBe(true);
  });

  it('detects when coordinate/script import will overwrite or move existing bubbles matched by order', () => {
    const pagesWithBubbles: WorkspaceGuardPage[] = [
      {
        id: 'p1',
        fileName: '01.jpg',
        balloons: [makeBubble('b1'), makeBubble('b2')],
        inpaintedImage: null,
      },
      {
        id: 'p2',
        fileName: '02.jpg',
        balloons: [],
        inpaintedImage: null,
      },
    ];

    const impact = inspectScriptImportImpact(pagesWithBubbles, [
      {
        pageNumber: 1,
        fileName: '01.jpg',
        bubbleNumber: 1,
        bbox: { x: 50, y: 60, width: 120, height: 70 },
        translatedText: 'Nuevo 1',
      },
      {
        pageNumber: 1,
        fileName: '01.jpg',
        bubbleNumber: 3,
        bbox: { x: 90, y: 200, width: 120, height: 70 },
        translatedText: 'Nuevo 3',
      },
      {
        pageNumber: 2,
        fileName: '02.jpg',
        bubbleNumber: 1,
        bbox: { x: 20, y: 30, width: 100, height: 50 },
        translatedText: 'Pág 2',
      },
    ]);

    expect(impact.shouldConfirm).toBe(true);
    expect(impact.hasCoordinatesInImport).toBe(true);
    expect(impact.existingBubblesUpdatedCount).toBe(1);
    expect(impact.existingBubblesWithCoordsCount).toBe(1);
    expect(impact.newBubblesCreatedCount).toBe(2);
    expect(impact.affectedPagesWithExistingBubbles).toBe(1);

    // Importing coordinates onto empty pages needs no overwrite confirmation
    const emptyPagesImpact = inspectScriptImportImpact(
      [{ id: 'p2', fileName: '02.jpg', balloons: [], inpaintedImage: null }],
      [
        {
          pageNumber: 1,
          fileName: '02.jpg',
          bubbleNumber: 1,
          bbox: { x: 20, y: 30, width: 100, height: 50 },
          translatedText: 'Pág 2',
        },
      ],
    );
    expect(emptyPagesImpact.shouldConfirm).toBe(false);
    expect(emptyPagesImpact.newBubblesCreatedCount).toBe(1);
  });

  it('computes Fit-to-Width viewport aligning tall webtoons to the top and centering short panels', () => {
    // Tall webtoon strip 800x12000 in 900x700 stage -> usable width 836 -> scale 1.045, offsetY = 20
    const webtoon = computeFitToWidthViewport(900, 700, 800, 12000);
    expect(webtoon.scale).toBeCloseTo(836 / 800, 4);
    expect(webtoon.offsetX).toBe(32);
    expect(webtoon.offsetY).toBe(20);

    // Short wide panel 1200x400 in 900x700 stage -> usable width 836 -> scaled height ~278 -> vertically centered
    const shortPanel = computeFitToWidthViewport(900, 700, 1200, 400);
    expect(shortPanel.scale).toBeCloseTo(836 / 1200, 4);
    expect(shortPanel.offsetY).toBeGreaterThan(150);
  });
});
