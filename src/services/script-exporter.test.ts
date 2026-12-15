import { describe, expect, it } from 'vitest';
import shonenPreset from '../data/presets/shonen-action.json';
import type { ProjectProfile } from '../core/types/project-profile';
import { createChapterPage } from './project-session-storage';
import {
  applyImportedScriptToPages,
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
});
