import JSZip from 'jszip';
import type { RenderedBubblePayload } from '../core/drivers/render-driver';
import { autoFitTextToBubble } from '../core/engine/auto-fit';
import {
  resolveBubbleStyle,
  type ITextMeasurer,
  type ProjectProfile,
  type TextRole,
} from '../core/types/project-profile';
import type { ResolvedFontInfo } from './font-resolver';
import { KonvaRenderDriver } from './konva-render-driver';
import type { ChapterPage } from './project-session-storage';
import { buildCanvasFontStack } from './text-box-geometry';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar una imagen para exportar el ZIP.'));
    img.src = src;
  });
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface ChapterZipExportOptions {
  pages: ChapterPage[];
  profile: ProjectProfile;
  resolvedFonts: Record<TextRole, ResolvedFontInfo> | null;
  measurer: ITextMeasurer;
  chapterName?: string;
  onProgress?: (current: number, total: number, fileName: string) => void;
}

/**
 * Renders every page in the chapter at original native resolution using a detached
 * `KonvaRenderDriver` (100% parity with dynamic z-order, brush/clone layers, gradients & auto-fit)
 * and bundles them as `01.png`, `02.png`... inside a ZIP `Blob`.
 */
export async function buildChapterZipBlob(options: ChapterZipExportOptions): Promise<Blob> {
  const { pages, profile, resolvedFonts, measurer, onProgress } = options;
  if (pages.length === 0) {
    throw new Error('No hay páginas para exportar.');
  }

  const zip = new JSZip();
  const padWidth = Math.max(2, String(pages.length).length);

  // Detached offscreen host container for pixel-identical Konva rendering
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.width = '1200px';
  host.style.height = '1600px';
  host.style.pointerEvents = 'none';
  host.style.opacity = '0';
  document.body.appendChild(host);

  const driver = new KonvaRenderDriver();
  driver.mount(host);

  try {
    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      const indexLabel = String(i + 1).padStart(padWidth, '0');
      const outputFileName = `${indexLabel}.png`;

      onProgress?.(i + 1, pages.length, outputFileName);

      const baseImg = await loadImage(page.rawImage);
      const natW = baseImg.naturalWidth || baseImg.width;
      const natH = baseImg.naturalHeight || baseImg.height;

      driver.resize(natW, natH);
      driver.setLayers(page.layers, page.activeLayerId);
      await driver.setBaseImage(baseImg, natW, natH);

      if (page.inpaintedImage) {
        const inpImg = await loadImage(page.inpaintedImage);
        await driver.setInpaintedLayer(inpImg);
      } else {
        await driver.setInpaintedLayer(null);
      }

      const payloads: RenderedBubblePayload[] = page.balloons.map((bubble) => {
        const style = resolveBubbleStyle(profile, bubble);
        const resolvedFamily =
          resolvedFonts?.[bubble.role]?.resolvedFamily ?? style.font.primaryFamily;
        const fontStack = buildCanvasFontStack(resolvedFamily, style.font.fallbacks);
        const layout = autoFitTextToBubble(bubble, style, measurer, {
          resolvedFontFamily: fontStack,
        });
        return {
          bubble,
          style,
          resolvedFontFamily: resolvedFamily,
          layout,
          paintFallbackCleanFill:
            !page.inpaintedImage &&
            bubble.role !== 'floating' &&
            Boolean(bubble.translatedText.trim()),
        };
      });

      driver.renderBubbles(payloads);

      // Export at exact native resolution (pixelRatio: 1) without guides
      const pngDataUrl = await driver.exportImage({
        format: 'png',
        pixelRatio: 1,
        includeOverlays: false,
      });

      zip.file(outputFileName, dataUrlToUint8Array(pngDataUrl));
    }

    return zip.generateAsync({ type: 'blob' });
  } finally {
    driver.dispose();
    host.remove();
  }
}

export async function exportChapterAsZip(options: ChapterZipExportOptions): Promise<void> {
  const zipBlob = await buildChapterZipBlob(options);
  const { chapterName, profile } = options;
  const safeName = (chapterName || profile.seriesTitle || profile.id || 'capitulo')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-');

  const url = URL.createObjectURL(zipBlob);
  const link = document.createElement('a');
  link.download = `${safeName}-capitulo.zip`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}
