import { describe, expect, it } from 'vitest';
import shonenPreset from '../../data/presets/shonen-action.json';
import type { MangaBubble, ProjectProfile } from '../types/project-profile';
import {
  buildAiTranslationExportTxt,
  ensureStableTranslationCodes,
  inspectChapterForAiExport,
  normalizeSingleLineText,
  sortBubblesInReadingOrder,
  type AiExportPageInput,
} from './ai-script-package';

const baseProfile: ProjectProfile = {
  ...(shonenPreset as unknown as ProjectProfile),
  seriesNotes: 'Kurogane habla seco y directo; trata de usted a los ancianos.',
};

function makeBubble(
  id: string,
  x: number,
  y: number,
  sourceText: string,
  extra?: Partial<MangaBubble>,
): MangaBubble {
  return {
    id,
    bbox: { x, y, width: 140, height: 90, rotation: 0 },
    shape: 'ellipse',
    role: 'dialogue',
    sourceText,
    translatedText: '',
    ...extra,
  };
}

describe('ai-script-package (Task 3: Exportar para IA)', () => {
  it('generates fixed unique codes across 75 pages (no limit) that stay identical after deleting or reordering pages and bubbles', () => {
    const pages: AiExportPageInput[] = Array.from({ length: 75 }, (_, i) => ({
      id: `pg-fixed-${i + 1}`,
      fileName: `${String(i + 1).padStart(3, '0')}.jpg`,
      ocrReadStatus: 'done',
      balloons: [
        makeBubble(`b-${i + 1}-a`, 500, 100, `Line ${i + 1}A`),
        makeBubble(`b-${i + 1}-b`, 100, 100, `Line ${i + 1}B`),
      ],
    }));

    const first = ensureStableTranslationCodes(pages);
    expect(first.changed).toBe(true);

    // Every single bubble across 75 pages (150 bubbles) has a unique MT-XXXXXX code
    const allCodes = first.pages.flatMap((p) => p.balloons.map((b) => b.translationCode));
    expect(allCodes).toHaveLength(150);
    expect(new Set(allCodes).size).toBe(150);
    expect(allCodes.every((c) => c && /^MT-[A-Z0-9]{6,}$/.test(c))).toBe(true);

    const codePage10B = first.pages[9].balloons[1].translationCode;
    const codePage75A = first.pages[74].balloons[0].translationCode;

    // Delete first 5 pages, reverse remaining pages, and swap bubbles inside page 10
    const mutatedPages: AiExportPageInput[] = first.pages
      .slice(5)
      .reverse()
      .map((p) =>
        p.id === 'pg-fixed-10' ? { ...p, balloons: [p.balloons[1], p.balloons[0]] } : p,
      );

    const second = ensureStableTranslationCodes(mutatedPages);
    expect(second.changed).toBe(false);

    const p10After = second.pages.find((p) => p.id === 'pg-fixed-10')!;
    const p75After = second.pages.find((p) => p.id === 'pg-fixed-75')!;
    expect(p10After.balloons[0].translationCode).toBe(codePage10B);
    expect(p75After.balloons[0].translationCode).toBe(codePage75A);
  });

  // Condition 2: Reading order (RTL for Japanese manga, LTR for webtoon), including late-added bubbles, WITHOUT reordering project array
  it('exports bubbles in RTL manga reading order (and LTR webtoon order) including late-added bubbles without mutating project bubble order', () => {
    const topLeft = makeBubble('top-left', 100, 110, 'Second in RTL, first in LTR');
    const bottomRight = makeBubble('bottom-right', 620, 520, 'Third in RTL, fourth in LTR');
    const bottomLeft = makeBubble('bottom-left', 120, 540, 'Fourth in RTL, third in LTR');
    // Added LAST in array, but physically sits top-right!
    const topRightLate = makeBubble('top-right-late', 640, 100, 'First in RTL, second in LTR');

    const page: AiExportPageInput = {
      id: 'pg-order',
      fileName: '01.jpg',
      ocrReadStatus: 'done',
      balloons: [topLeft, bottomRight, bottomLeft, topRightLate],
    };
    const originalIdOrder = page.balloons.map((b) => b.id);

    // RTL Japanese manga order
    const rtlSorted = sortBubblesInReadingOrder(page.balloons, 'rtl');
    expect(rtlSorted.map((b) => b.id)).toEqual([
      'top-right-late',
      'top-left',
      'bottom-right',
      'bottom-left',
    ]);

    // LTR webtoon order
    const ltrSorted = sortBubblesInReadingOrder(page.balloons, 'ltr');
    expect(ltrSorted.map((b) => b.id)).toEqual([
      'top-left',
      'top-right-late',
      'bottom-left',
      'bottom-right',
    ]);

    // Verify full export preserves project bubble order untouched!
    const rtlProfile: ProjectProfile = { ...baseProfile, readingDirection: 'rtl' };
    const exported = buildAiTranslationExportTxt([page], rtlProfile);
    expect(exported.pagesWithCodes[0].balloons.map((b) => b.id)).toEqual(originalIdOrder);

    const posFirst = exported.text.indexOf('First in RTL');
    const posSecond = exported.text.indexOf('Second in RTL');
    const posThird = exported.text.indexOf('Third in RTL');
    const posFourth = exported.text.indexOf('Fourth in RTL');
    expect(posFirst).toBeGreaterThan(-1);
    expect(posFirst).toBeLessThan(posSecond);
    expect(posSecond).toBeLessThan(posThird);
    expect(posThird).toBeLessThan(posFourth);
  });

  // Condition 3: Strictly 1 line per bubble even with multiline OCR
  it('flattens multiline OCR into a single line per bubble and includes instructions, glossary, and series notes', () => {
    expect(normalizeSingleLineText('Line 1\r\nLine 2\n\n  Line\t3  ')).toBe('Line 1 Line 2 Line 3');

    const page: AiExportPageInput = {
      id: 'pg-multi',
      fileName: '01.jpg',
      ocrReadStatus: 'done',
      balloons: [
        makeBubble('b-ml', 200, 100, 'FIRST LINE\nSECOND LINE\r\nTHIRD LINE'),
      ],
    };

    const res = buildAiTranslationExportTxt([page], baseProfile);
    expect(res.text).toContain('INSTRUCCIONES PARA LA IA');
    expect(res.text).toContain('Kurogane habla seco y directo');
    expect(res.text).toContain('Glosario obligatorio:');
    expect(res.text).toContain('NUNCA cambies, borres, inventes ni renumeres los códigos');

    const code = res.pagesWithCodes[0].balloons[0].translationCode!;
    const matchingLines = res.text.split('\n').filter((l) => l.startsWith(`[${code}]`));
    expect(matchingLines).toHaveLength(1);
    expect(matchingLines[0]).toContain('FIRST LINE SECOND LINE THIRD LINE');
  });

  // Condition 4: Skip empty-text bubbles and report exact count & pages (plus unread pages)
  it('skips empty-text bubbles in export and reports exactly how many and on which pages', () => {
    const pages: AiExportPageInput[] = [
      {
        id: 'p1',
        fileName: '01.jpg',
        ocrReadStatus: 'done',
        balloons: [
          makeBubble('b1', 100, 100, 'Hello there'),
          makeBubble('b2-empty', 200, 200, '   \n  '),
        ],
      },
      {
        id: 'p2',
        fileName: '02.jpg',
        ocrReadStatus: 'unread',
        balloons: [
          makeBubble('b3-empty', 100, 100, ''),
          makeBubble('b4-empty', 200, 200, '\n'),
        ],
      },
    ];

    const precheck = inspectChapterForAiExport(pages);
    expect(precheck.totalUnreadPages).toBe(1);
    expect(precheck.partialManualCount).toBe(1);
    expect(precheck.exportableBubblesCount).toBe(1);
    expect(precheck.emptyTextBubblesCount).toBe(3);
    expect(precheck.emptyTextPages).toEqual([
      { pageIndex: 0, pageNumber: 1, fileName: '01.jpg', emptyBubbleCount: 1 },
      { pageIndex: 1, pageNumber: 2, fileName: '02.jpg', emptyBubbleCount: 2 },
    ]);

    const res = buildAiTranslationExportTxt(pages, baseProfile);
    const codeLines = res.text.split('\n').filter((l) => /^\[MT-[A-Z0-9]+\]/.test(l));
    expect(codeLines).toHaveLength(1);
    expect(codeLines[0]).toContain('Hello there');
  });

  // Condition 1: `onlyPending: true` includes already-translated bubbles as NO-CODE reference marked "NO TRADUCIR"
  it('exports only pending bubbles with codes while including already-translated bubbles without codes marked as NO TRADUCIR', () => {
    const pages: AiExportPageInput[] = [
      {
        id: 'p1',
        fileName: '01.jpg',
        ocrReadStatus: 'done',
        balloons: [
          makeBubble('b-done', 600, 100, 'Wait right there!', {
            translatedText: '¡Espera ahí mismo!\nNo te muevas.',
          }),
          makeBubble('b-pending', 100, 120, 'Who are you?'),
          makeBubble('b-empty', 300, 400, ''),
        ],
      },
    ];

    const res = buildAiTranslationExportTxt(pages, { ...baseProfile, readingDirection: 'rtl' }, {
      onlyPending: true,
    });

    expect(res.report.exportableBubblesCount).toBe(1);
    expect(res.report.referenceBubblesCount).toBe(1);
    expect(res.report.emptyTextBubblesCount).toBe(1);

    const pendingCode = res.pagesWithCodes[0].balloons[1].translationCode!;
    const doneCode = res.pagesWithCodes[0].balloons[0].translationCode!;

    // Already-translated line is present as reference WITHOUT its code and flattened to 1 line
    expect(res.text).toContain('[YA TRADUCIDO - NO TRADUCIR] (Diálogo) ¡Espera ahí mismo! No te muevas.');
    expect(res.text).not.toContain(`[${doneCode}]`);

    // Pending bubble has its fixed code
    expect(res.text).toContain(`[${pendingCode}] (Diálogo) Who are you?`);

    // Reference appears BEFORE pending bubble in RTL order (x=600 before x=100)
    expect(res.text.indexOf('[YA TRADUCIDO - NO TRADUCIR]')).toBeLessThan(
      res.text.indexOf(`[${pendingCode}]`),
    );
  });
});
