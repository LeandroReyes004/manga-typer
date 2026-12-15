import { describe, expect, it } from 'vitest';
import { ApproximateTextMeasurer } from '../types/project-profile';
import { breakLines, detectOrphan } from './line-breaker';

describe('line-breaker', () => {
  const measurer = new ApproximateTextMeasurer();

  it('avoids leaving a short orphan word on the last line when balanced wrapping is possible', () => {
    const result = breakLines('No puedo creer que hayas venido hasta aquí ya', measurer, {
      maxWidth: 180,
      fontFamily: 'Comic Neue',
      fontSize: 16,
      lineHeight: 1.15,
      uppercase: true,
      avoidOrphans: true,
    });

    expect(result.lines.length).toBeGreaterThanOrEqual(2);
    expect(result.hasOrphan).toBe(false);
    expect(result.overflowed).toBe(false);
  });

  it('preserves explicit manual line breaks', () => {
    const result = breakLines('Primera línea\nSegunda línea', measurer, {
      maxWidth: 300,
      fontFamily: 'Comic Neue',
      fontSize: 16,
      lineHeight: 1.15,
    });

    expect(result.lines).toEqual(['Primera línea', 'Segunda línea']);
  });

  it('hyphenates an overly long single word without crashing', () => {
    const result = breakLines('Supercalifragilisticoespialidoso', measurer, {
      maxWidth: 90,
      fontFamily: 'Comic Neue',
      fontSize: 16,
      lineHeight: 1.15,
    });

    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines[0].endsWith('-')).toBe(true);
  });

  it('detects a short orphan word on the last line', () => {
    expect(detectOrphan(['ESTO ES UNA PRUEBA', 'DE'])).toBe(true);
    expect(detectOrphan(['ESTO ES UNA', 'PRUEBA LARGA'])).toBe(false);
    expect(detectOrphan(['SOLO'])).toBe(false);
  });
});
