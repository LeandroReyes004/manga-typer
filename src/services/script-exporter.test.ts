import { describe, expect, it } from 'vitest';
import shonenPreset from '../data/presets/shonen-action.json';
import type { ProjectProfile } from '../core/types/project-profile';
import { createChapterPage } from './project-session-storage';
import {
  applyImportedScriptToPages,
  buildScriptWithCoordinatesJson,
  buildTranslationScriptCsv,
  buildTranslationScriptText,
  parseImportedScript,
} from './script-exporter';

const profile = shonenPreset as unknown as ProjectProfile;

describe('script-exporter TXT/MD and CSV round-trip', () => {
  const samplePages = [
    createChapterPage('01.jpg', 'data:image/png;base64,AAA', {
      balloons: [
        {
          id: 'b1',
          bbox: { x: 10, y: 20, width: 120, height: 80 },
          shape: 'ellipse',
          role: 'dialogue',
          sourceText: '待っていたぞ',
          translatedText: 'Te estaba esperando',
        },
        {
          id: 'b2',
          bbox: { x: 200, y: 120, width: 150, height: 90 },
          shape: 'spiky',
          role: 'shout',
          sourceText: '斬鉄！！',
          translatedText: '¡Filo de Hierro!!',
        },
      ],
    }),
    createChapterPage('02.jpg', 'data:image/png;base64,BBB', {
      balloons: [
        {
          id: 'b3',
          bbox: { x: 50, y: 60, width: 140, height: 100 },
          shape: 'cloud',
          role: 'thought',
          sourceText: 'まずい…',
          translatedText: 'Maldición...',
        },
      ],
    }),
  ];

  it('exports TXT/MD grouped by page and re-imports proofread edits preserving coordinates', () => {
    const txt = buildTranslationScriptText(samplePages, profile);
    expect(txt).toContain('=== Página 1 (01.jpg) ===');
    expect(txt).toContain('#1 [Diálogo]');
    expect(txt).toContain('=== Página 2 (02.jpg) ===');

    const edited = txt
      .replace('Te estaba esperando', '¡Al fin llegaste, Kurogane!')
      .replace('Maldición...', 'Esto se puso feo...');

    const entries = parseImportedScript(edited, 'guion.txt', profile);
    expect(entries).toHaveLength(3);

    const applied = applyImportedScriptToPages(samplePages, entries);
    expect(applied.updatedCount).toBe(3);
    expect(applied.pages[0].balloons[0].translatedText).toBe('¡Al fin llegaste, Kurogane!');
    expect(applied.pages[0].balloons[0].bbox).toEqual({ x: 10, y: 20, width: 120, height: 80 });
    expect(applied.pages[1].balloons[0].translatedText).toBe('Esto se puso feo...');
  });

  it('exports UTF-8 BOM CSV for Excel and re-imports edits with commas and accents', () => {
    const csv = buildTranslationScriptCsv(samplePages, profile);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Página,Globo,Rol,Texto Original,Traducción');

    const editedCsv = csv.replace(
      'Te estaba esperando',
      '"Oye, niño, ¡qué sorpresa tan extraña!"',
    );
    const entries = parseImportedScript(editedCsv, 'capitulo.csv', profile);
    const applied = applyImportedScriptToPages(samplePages, entries);

    expect(applied.updatedCount).toBe(3);
    expect(applied.pages[0].balloons[0].translatedText).toBe(
      'Oye, niño, ¡qué sorpresa tan extraña!',
    );
  });

  it('exports .mtyper-layout.json with coordinates and recreates bubbles on freshly cleaned empty pages (scaling proportionally)', () => {
    const sizedPages = [
      createChapterPage('01.jpg', 'data:image/png;base64,AAA', {
        width: 800,
        height: 1200,
        balloons: [
          {
            id: 'b1',
            bbox: { x: 100, y: 200, width: 160, height: 80, rotation: 0 },
            shape: 'ellipse',
            role: 'dialogue',
            sourceText: 'THE ONE I THREW AWAY',
            translatedText: 'El que tiré en el almacén',
          },
        ],
      }),
    ];

    const layoutJson = buildScriptWithCoordinatesJson(sizedPages, profile);
    const entries = parseImportedScript(layoutJson, 'cap77.mtyper-layout.json', profile);
    expect(entries).toHaveLength(1);
    expect(entries[0].bbox).toEqual({ x: 100, y: 200, width: 160, height: 80, rotation: 0 });

    // Typesetter opens a freshly cleaned page at 2x resolution (1600x2400) with 0 bubbles
    const cleanEmptyPages = [
      createChapterPage('01.jpg', 'data:image/png;base64,CLEAN', {
        width: 1600,
        height: 2400,
        balloons: [],
      }),
    ];

    const applied = applyImportedScriptToPages(cleanEmptyPages, entries);
    expect(applied.createdCount).toBe(1);
    expect(applied.updatedCount).toBe(0);
    expect(applied.pages[0].balloons).toHaveLength(1);
    expect(applied.pages[0].balloons[0].bbox).toEqual({
      x: 200,
      y: 400,
      width: 320,
      height: 160,
      rotation: 0,
    });
    expect(applied.pages[0].balloons[0].sourceText).toBe('THE ONE I THREW AWAY');
    expect(applied.pages[0].balloons[0].translatedText).toBe('El que tiré en el almacén');
  });

  it('preserves position, size, rotation (including negative) and shape across layout JSON, CSV, and TXT — both on empty pages and when updating existing bubbles', () => {
    const richPages = [
      createChapterPage('01.jpg', 'data:image/png;base64,AAA', {
        width: 1000,
        height: 1500,
        balloons: [
          {
            id: 'b1',
            bbox: { x: -12, y: 180, width: 220, height: 110, rotation: -17 },
            shape: 'spiky',
            role: 'shout',
            sourceText: 'STOP!',
            translatedText: '¡ALTO!',
          },
          {
            id: 'b2',
            bbox: { x: 410, y: 720, width: 190, height: 95, rotation: 22 },
            shape: 'cloud',
            role: 'thought',
            sourceText: 'Why...?',
            translatedText: '¿Por qué...?',
          },
        ],
      }),
    ];

    // 1. Layout JSON -> empty page (same size) & existing page (with stale coords/shape)
    const jsonText = buildScriptWithCoordinatesJson(richPages, profile);
    const jsonEntries = parseImportedScript(jsonText, 'cap.mtyper-layout.json', profile);
    expect(jsonEntries[0].bbox).toEqual({ x: -12, y: 180, width: 220, height: 110, rotation: -17 });
    expect(jsonEntries[0].shape).toBe('spiky');
    expect(jsonEntries[1].bbox).toEqual({ x: 410, y: 720, width: 190, height: 95, rotation: 22 });
    expect(jsonEntries[1].shape).toBe('cloud');

    const staleExistingPages = [
      createChapterPage('01.jpg', 'data:image/png;base64,AAA', {
        width: 1000,
        height: 1500,
        balloons: [
          {
            id: 'b1',
            bbox: { x: 1, y: 1, width: 50, height: 50, rotation: 0 },
            shape: 'ellipse',
            role: 'dialogue',
            sourceText: 'STOP!',
            translatedText: '',
          },
          {
            id: 'b2',
            bbox: { x: 2, y: 2, width: 50, height: 50, rotation: 5 },
            shape: 'rectangle',
            role: 'dialogue',
            sourceText: 'Why...?',
            translatedText: '',
          },
        ],
      }),
    ];

    const updatedFromJson = applyImportedScriptToPages(staleExistingPages, jsonEntries);
    expect(updatedFromJson.updatedCount).toBe(2);
    expect(updatedFromJson.pages[0].balloons[0].bbox).toEqual({
      x: -12,
      y: 180,
      width: 220,
      height: 110,
      rotation: -17,
    });
    expect(updatedFromJson.pages[0].balloons[0].shape).toBe('spiky');
    expect(updatedFromJson.pages[0].balloons[1].bbox).toEqual({
      x: 410,
      y: 720,
      width: 190,
      height: 95,
      rotation: 22,
    });
    expect(updatedFromJson.pages[0].balloons[1].shape).toBe('cloud');

    // 2. CSV -> empty page
    const csvText = buildTranslationScriptCsv(richPages, profile);
    const csvEntries = parseImportedScript(csvText, 'cap.csv', profile);
    const fromCsv = applyImportedScriptToPages(
      [createChapterPage('01.jpg', 'data:image/png;base64,AAA', { width: 1000, height: 1500, balloons: [] })],
      csvEntries,
    );
    expect(fromCsv.createdCount).toBe(2);
    expect(fromCsv.pages[0].balloons[0].bbox).toEqual({
      x: -12,
      y: 180,
      width: 220,
      height: 110,
      rotation: -17,
    });
    expect(fromCsv.pages[0].balloons[0].shape).toBe('spiky');
    expect(fromCsv.pages[0].balloons[1].bbox).toEqual({
      x: 410,
      y: 720,
      width: 190,
      height: 95,
      rotation: 22,
    });
    expect(fromCsv.pages[0].balloons[1].shape).toBe('cloud');

    // 3. TXT -> empty page (including negative X, rotation, and shape)
    const txtText = buildTranslationScriptText(richPages, profile);
    const txtEntries = parseImportedScript(txtText, 'cap.txt', profile);
    const fromTxt = applyImportedScriptToPages(
      [createChapterPage('01.jpg', 'data:image/png;base64,AAA', { width: 1000, height: 1500, balloons: [] })],
      txtEntries,
    );
    expect(fromTxt.createdCount).toBe(2);
    expect(fromTxt.pages[0].balloons[0].bbox).toEqual({
      x: -12,
      y: 180,
      width: 220,
      height: 110,
      rotation: -17,
    });
    expect(fromTxt.pages[0].balloons[0].shape).toBe('spiky');
    expect(fromTxt.pages[0].balloons[1].bbox).toEqual({
      x: 410,
      y: 720,
      width: 190,
      height: 95,
      rotation: 22,
    });
    expect(fromTxt.pages[0].balloons[1].shape).toBe('cloud');

    // 4. Plain TXT without coordinates still preserves existing bubble geometry untouched
    const plainTextOnly = '=== Página 1 (01.jpg) ===\n\n#1 [Grito]\nOriginal: STOP!\nTraducción: ¡DETENTE!\n';
    const plainEntries = parseImportedScript(plainTextOnly, 'solo-texto.txt', profile);
    const appliedPlain = applyImportedScriptToPages(richPages, plainEntries);
    expect(appliedPlain.pages[0].balloons[0].translatedText).toBe('¡DETENTE!');
    expect(appliedPlain.pages[0].balloons[0].bbox).toEqual({
      x: -12,
      y: 180,
      width: 220,
      height: 110,
      rotation: -17,
    });
    expect(appliedPlain.pages[0].balloons[0].shape).toBe('spiky');
  });
});
