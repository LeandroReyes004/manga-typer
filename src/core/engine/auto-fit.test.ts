import { describe, expect, it } from 'vitest';
import {
  ApproximateTextMeasurer,
  type MangaBubble,
  type TypographyStyle,
} from '../types/project-profile';
import { autoFitTextToBubble, computeSafeInnerBox } from './auto-fit';

const sampleStyle: TypographyStyle = {
  role: 'dialogue',
  label: 'Diálogo',
  font: {
    primaryFamily: 'CC Wild Words',
    fallbacks: ['Comic Neue', 'sans-serif'],
    weight: 700,
    style: 'normal',
  },
  minFontSize: 10,
  maxFontSize: 42,
  lineHeight: 1.14,
  letterSpacing: 0.2,
  uppercase: true,
  textAlign: 'center',
  fill: '#111111',
  paddingRatio: 0.12,
  preferDiamondShape: true,
};

describe('auto-fit binary search engine', () => {
  const measurer = new ApproximateTextMeasurer();

  it('shrinks font size for long text inside a small elliptical bubble', () => {
    const bubble: MangaBubble = {
      id: 'b1',
      shape: 'ellipse',
      role: 'dialogue',
      bbox: { x: 100, y: 100, width: 160, height: 190 },
      sourceText: 'お前はもう死んでいる',
      translatedText:
        '¡No importa cuántas veces te levantes, nunca podrás superar esta técnica secreta!',
    };

    const result = autoFitTextToBubble(bubble, sampleStyle, measurer);
    expect(result.overflow).toBe(false);
    expect(result.fontSize).toBeGreaterThanOrEqual(sampleStyle.minFontSize);
    expect(result.fontSize).toBeLessThan(sampleStyle.maxFontSize);
    expect(result.fittedHeight).toBeLessThanOrEqual(result.innerBox.height + 0.5);
    expect(result.iterations).toBeLessThanOrEqual(14);
  });

  it('expands toward maxFontSize for short exclamations inside large bubbles', () => {
    const bubble: MangaBubble = {
      id: 'b2',
      shape: 'spiky',
      role: 'shout',
      bbox: { x: 20, y: 20, width: 380, height: 240 },
      sourceText: 'なにっ！？',
      translatedText: '¡¿QUÉ?!',
    };

    const result = autoFitTextToBubble(bubble, sampleStyle, measurer);
    expect(result.overflow).toBe(false);
    expect(result.fontSize).toBe(sampleStyle.maxFontSize);
    expect(result.lines).toEqual(['¡¿QUÉ?!']);
  });

  it('reports overflow when text cannot fit even at minFontSize', () => {
    const tinyBubble: MangaBubble = {
      id: 'b3',
      shape: 'ellipse',
      role: 'dialogue',
      bbox: { x: 0, y: 0, width: 60, height: 50 },
      sourceText: '',
      translatedText:
        'Este texto es deliberadamente demasiado extenso para caber en un globo diminuto incluso al tamaño mínimo.',
    };

    const result = autoFitTextToBubble(tinyBubble, sampleStyle, measurer);
    expect(result.fontSize).toBe(sampleStyle.minFontSize);
    expect(result.overflow).toBe(true);
  });

  it('computes tighter inner boxes for spiky bubbles than rectangular captions', () => {
    const bbox = { x: 0, y: 0, width: 200, height: 200 };
    const rectBox = computeSafeInnerBox(bbox, 'rectangle', 0.1);
    const spikyBox = computeSafeInnerBox(bbox, 'spiky', 0.1);

    expect(spikyBox.width).toBeLessThan(rectBox.width);
    expect(spikyBox.height).toBeLessThan(rectBox.height);
  });

  it('applies manual fontScale multiplier (50% - 200%) cleanly on top of auto-fit', () => {
    const baseBubble: MangaBubble = {
      id: 'b4',
      shape: 'rectangle',
      role: 'dialogue',
      bbox: { x: 0, y: 0, width: 240, height: 140 },
      sourceText: '',
      translatedText: 'Prueba de escala manual',
    };

    const baseRes = autoFitTextToBubble(baseBubble, sampleStyle, measurer);
    const scaledUp = autoFitTextToBubble({ ...baseBubble, fontScale: 1.5 }, sampleStyle, measurer);
    const scaledDown = autoFitTextToBubble({ ...baseBubble, fontScale: 0.5 }, sampleStyle, measurer);

    expect(scaledUp.fontSize).toBeGreaterThan(baseRes.fontSize);
    expect(scaledDown.fontSize).toBeLessThan(baseRes.fontSize);
  });
});
