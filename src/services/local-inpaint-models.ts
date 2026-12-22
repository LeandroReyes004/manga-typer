export type OnnxInpaintModelId = 'lama-manga-fp16' | 'aot-manga' | 'lama-manga-int8';

export interface InpaintCacheInfo {
  lamaMangaFp16Cached: boolean;
  aotMangaCached: boolean;
  lamaMangaInt8Cached: boolean;
}

export const MODEL_CACHE_NAME = 'manga-typer-onnx-inpaint-v2';

export const MODEL_SPECS: Record<
  OnnxInpaintModelId,
  { label: string; url: string; approxMb: number; preferWasm?: boolean }
> = {
  'lama-manga-fp16': {
    label: 'LaMa-Manga FP16 (Máx. Calidad)',
    url: 'https://huggingface.co/Liiesl/lama-manga-onnx-quant/resolve/main/lama-manga_fp16.onnx',
    approxMb: 104,
  },
  'aot-manga': {
    label: 'AOT-Manga (Ultra Rápido · 22 MB)',
    url: 'https://huggingface.co/ogkalu/aot-inpainting/resolve/main/aot.onnx',
    approxMb: 22,
  },
  'lama-manga-int8': {
    label: 'LaMa-Manga INT8 (Bajo Consumo)',
    url: 'https://huggingface.co/Liiesl/lama-manga-onnx-quant/resolve/main/lama-manga_int8.onnx',
    approxMb: 57,
    preferWasm: true,
  },
};
