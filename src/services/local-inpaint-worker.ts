/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web';
import {
  MODEL_CACHE_NAME,
  MODEL_SPECS,
  type InpaintCacheInfo,
  type OnnxInpaintModelId,
} from './local-inpaint-models';

export type { InpaintCacheInfo, OnnxInpaintModelId };

export interface InpaintCropJob {
  id: string;
  size: number; // 512
  imageRgbaBuffer: ArrayBuffer; // size * size * 4
  maskAlphaBuffer: ArrayBuffer; // size * size (255 = hole/inpaint, 0 = keep)
}

export type InpaintWorkerRequest =
  | {
      type: 'RUN_INPAINT_BATCH';
      requestId: string;
      model: OnnxInpaintModelId;
      jobs: InpaintCropJob[];
    }
  | {
      type: 'CHECK_CACHE';
      requestId: string;
    }
  | {
      type: 'CLEAR_CACHE';
      requestId: string;
    }
  | {
      type: 'DISPOSE';
    };

export interface InpaintCropResult {
  id: string;
  size: number;
  rgbaBuffer: ArrayBuffer;
}

export type InpaintWorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: string;
      message: string;
      percent: number;
      backend?: 'webgpu' | 'wasm';
    }
  | {
      type: 'RESULT';
      requestId: string;
      backend: 'webgpu' | 'wasm';
      results: InpaintCropResult[];
    }
  | {
      type: 'CACHE_STATUS';
      requestId: string;
      info: InpaintCacheInfo;
    }
  | {
      type: 'ERROR';
      requestId: string;
      error: string;
    }
  | {
      type: 'DISPOSED';
    };

// Load ONNX Runtime WASM binaries from jsDelivr CDN (avoids >25MB single-file limit on Cloudflare Pages)
const ORT_WASM_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

// Safe single-threaded SIMD WASM (no COOP/COEP headers required) + WebGPU when compatible
ort.env.wasm.wasmPaths = ORT_WASM_CDN;
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;
ort.env.wasm.proxy = false;

let activeSession: ort.InferenceSession | null = null;
let activeModelId: OnnxInpaintModelId | null = null;
let activeBackend: 'webgpu' | 'wasm' = 'wasm';

function post(msg: InpaintWorkerResponse, transferables?: Transferable[]): void {
  if (transferables && transferables.length > 0) {
    self.postMessage(msg, transferables);
  } else {
    self.postMessage(msg);
  }
}

async function fetchModelBytesWithCache(
  model: OnnxInpaintModelId,
  requestId: string,
): Promise<Uint8Array> {
  const spec = MODEL_SPECS[model];
  const hasCacheApi = typeof caches !== 'undefined';

  if (hasCacheApi) {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(spec.url);
      if (cached) {
        post({
          type: 'PROGRESS',
          requestId,
          message: `Cargando ${spec.label} desde caché local...`,
          percent: 16,
        });
        const buf = await cached.arrayBuffer();
        if (buf.byteLength > 1024 * 1024) {
          return new Uint8Array(buf);
        }
      }
    } catch {
      // Cache API unavailable; fall through to network
    }
  }

  post({
    type: 'PROGRESS',
    requestId,
    message: `Descargando ${spec.label} (~${spec.approxMb} MB, solo la 1.ª vez)...`,
    percent: 6,
  });

  const response = await fetch(spec.url, { mode: 'cors' });
  if (!response.ok) {
    throw new Error(
      `No se pudo descargar ${spec.label} (HTTP ${response.status}). Verifica tu conexión a internet.`,
    );
  }

  const totalBytes = Number(response.headers.get('content-length')) || spec.approxMb * 1024 * 1024;
  const reader = response.body?.getReader();

  let bytes: Uint8Array;
  if (reader) {
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastReportAt = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const now = performance.now();
        if (now - lastReportAt > 180) {
          lastReportAt = now;
          const mbDone = (received / (1024 * 1024)).toFixed(1);
          const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
          const frac = Math.min(1, received / Math.max(1, totalBytes));
          post({
            type: 'PROGRESS',
            requestId,
            message: `Descargando ${spec.label}: ${mbDone} / ${mbTotal} MB...`,
            percent: Math.round(6 + frac * 24),
          });
        }
      }
    }

    bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
  }

  if (hasCacheApi) {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await cache.put(
        spec.url,
        new Response(copy.buffer, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(copy.byteLength),
          },
        }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  return bytes;
}

async function disposeActiveSession(): Promise<void> {
  if (activeSession) {
    try {
      await activeSession.release();
    } catch {
      // Ignore release errors
    }
    activeSession = null;
    activeModelId = null;
  }
}

async function ensureSession(
  model: OnnxInpaintModelId,
  requestId: string,
): Promise<{ session: ort.InferenceSession; backend: 'webgpu' | 'wasm' }> {
  if (activeSession && activeModelId === model) {
    return { session: activeSession, backend: activeBackend };
  }

  await disposeActiveSession();

  const modelBytes = await fetchModelBytesWithCache(model, requestId);
  const spec = MODEL_SPECS[model];

  post({
    type: 'PROGRESS',
    requestId,
    message: `Inicializando motor ONNX para ${spec.label}...`,
    percent: 32,
  });

  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

  if (hasWebGpu && !spec.preferWasm) {
    try {
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['webgpu'],
        graphOptimizationLevel: 'all',
      });
      activeSession = session;
      activeModelId = model;
      activeBackend = 'webgpu';
      return { session, backend: 'webgpu' };
    } catch {
      // Fall back cleanly to WASM SIMD
    }
  }

  const wasmSession = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  activeSession = wasmSession;
  activeModelId = model;
  activeBackend = 'wasm';
  return { session: wasmSession, backend: 'wasm' };
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * LaMa-Manga Single-Input 4-Channel ONNX (`Liiesl/lama-manga-onnx-quant`):
 *  - Input `input`: float32 [1, 4, 512, 512]
 *      ch 0..2 = img_rgb_0_1 * (1 - mask)   (hole zeroed!)
 *      ch 3    = mask (1.0 = hole to fill, 0.0 = keep)
 *  - Output `output`: float32 [1, 3, 512, 512] (0..1 RGB, auto-scaled if 0..255)
 */
async function runLamaManga4ChCrop(
  session: ort.InferenceSession,
  job: InpaintCropJob,
): Promise<ArrayBuffer> {
  const { size } = job;
  const hw = size * size;
  const rgba = new Uint8ClampedArray(job.imageRgbaBuffer);
  const maskIn = new Uint8Array(job.maskAlphaBuffer);

  const packed = new Float32Array(4 * hw);

  for (let i = 0; i < hw; i += 1) {
    const p = i * 4;
    const isHole = maskIn[i] > 127 ? 1.0 : 0.0;
    const keep = 1.0 - isHole;
    packed[i] = (rgba[p] / 255) * keep;
    packed[hw + i] = (rgba[p + 1] / 255) * keep;
    packed[2 * hw + i] = (rgba[p + 2] / 255) * keep;
    packed[3 * hw + i] = isHole;
  }

  const inputName = session.inputNames[0] ?? 'input';
  const inputTensor = new ort.Tensor('float32', packed, [1, 4, size, size]);

  let results: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    results = await session.run({ [inputName]: inputTensor });

    const outName = session.outputNames[0] ?? 'output';
    const outTensor = results[outName];
    const outData = outTensor.data as Float32Array;

    let maxSample = 0;
    const step = Math.max(1, Math.floor(outData.length / 2048));
    for (let i = 0; i < outData.length; i += step) {
      if (outData[i] > maxSample) maxSample = outData[i];
    }
    const scale = maxSample <= 2.0 ? 255 : 1;

    const outRgba = new Uint8ClampedArray(hw * 4);
    for (let i = 0; i < hw; i += 1) {
      const p = i * 4;
      outRgba[p] = clampByte(outData[i] * scale);
      outRgba[p + 1] = clampByte(outData[hw + i] * scale);
      outRgba[p + 2] = clampByte(outData[2 * hw + i] * scale);
      outRgba[p + 3] = 255;
    }

    return outRgba.buffer;
  } finally {
    inputTensor.dispose();
    if (results) {
      for (const tensor of Object.values(results)) {
        try {
          tensor.dispose();
        } catch {
          // Ignore dispose errors
        }
      }
    }
  }
}

/**
 * AOT-GAN Manga Inpainting (`ogkalu/aot-inpainting/aot.onnx`):
 *  - Input `image`: float32 [1, 3, 512, 512], ((pixel / 127.5) - 1.0) * (1.0 - mask)
 *  - Input `mask`:  float32 [1, 1, 512, 512], 1.0 = hole to fill, 0.0 = keep
 *  - Output `inpainted`: float32 [1, 3, 512, 512] in [-1.0, 1.0]
 */
async function runAotMangaCrop(
  session: ort.InferenceSession,
  job: InpaintCropJob,
): Promise<ArrayBuffer> {
  const { size } = job;
  const hw = size * size;
  const rgba = new Uint8ClampedArray(job.imageRgbaBuffer);
  const maskIn = new Uint8Array(job.maskAlphaBuffer);

  const imageChw = new Float32Array(3 * hw);
  const maskChw = new Float32Array(hw);

  for (let i = 0; i < hw; i += 1) {
    const p = i * 4;
    const isHole = maskIn[i] > 127 ? 1.0 : 0.0;
    const keep = 1.0 - isHole;
    imageChw[i] = (rgba[p] / 127.5 - 1.0) * keep;
    imageChw[hw + i] = (rgba[p + 1] / 127.5 - 1.0) * keep;
    imageChw[2 * hw + i] = (rgba[p + 2] / 127.5 - 1.0) * keep;
    maskChw[i] = isHole;
  }

  const imageName = session.inputNames[0] ?? 'image';
  const maskName = session.inputNames[1] ?? 'mask';
  const imageTensor = new ort.Tensor('float32', imageChw, [1, 3, size, size]);
  const maskTensor = new ort.Tensor('float32', maskChw, [1, 1, size, size]);

  let results: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    results = await session.run({
      [imageName]: imageTensor,
      [maskName]: maskTensor,
    });

    const outName = session.outputNames[0] ?? 'inpainted';
    const outTensor = results[outName];
    const outData = outTensor.data as Float32Array;

    const outRgba = new Uint8ClampedArray(hw * 4);
    for (let i = 0; i < hw; i += 1) {
      const p = i * 4;
      outRgba[p] = clampByte((outData[i] + 1.0) * 127.5);
      outRgba[p + 1] = clampByte((outData[hw + i] + 1.0) * 127.5);
      outRgba[p + 2] = clampByte((outData[2 * hw + i] + 1.0) * 127.5);
      outRgba[p + 3] = 255;
    }

    return outRgba.buffer;
  } finally {
    imageTensor.dispose();
    maskTensor.dispose();
    if (results) {
      for (const tensor of Object.values(results)) {
        try {
          tensor.dispose();
        } catch {
          // Ignore dispose errors
        }
      }
    }
  }
}

async function checkCacheStatus(): Promise<InpaintCacheInfo> {
  if (typeof caches === 'undefined') {
    return { lamaMangaFp16Cached: false, aotMangaCached: false, lamaMangaInt8Cached: false };
  }
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const [fp16Match, aotMatch, int8Match] = await Promise.all([
      cache.match(MODEL_SPECS['lama-manga-fp16'].url),
      cache.match(MODEL_SPECS['aot-manga'].url),
      cache.match(MODEL_SPECS['lama-manga-int8'].url),
    ]);
    return {
      lamaMangaFp16Cached: Boolean(fp16Match),
      aotMangaCached: Boolean(aotMatch),
      lamaMangaInt8Cached: Boolean(int8Match),
    };
  } catch {
    return { lamaMangaFp16Cached: false, aotMangaCached: false, lamaMangaInt8Cached: false };
  }
}

self.onmessage = async (event: MessageEvent<InpaintWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'DISPOSE') {
    await disposeActiveSession();
    post({ type: 'DISPOSED' });
    return;
  }

  if (msg.type === 'CHECK_CACHE') {
    const info = await checkCacheStatus();
    post({ type: 'CACHE_STATUS', requestId: msg.requestId, info });
    return;
  }

  if (msg.type === 'CLEAR_CACHE') {
    await disposeActiveSession();
    if (typeof caches !== 'undefined') {
      try {
        await caches.delete(MODEL_CACHE_NAME);
      } catch {
        // Ignore
      }
    }
    post({
      type: 'CACHE_STATUS',
      requestId: msg.requestId,
      info: { lamaMangaFp16Cached: false, aotMangaCached: false, lamaMangaInt8Cached: false },
    });
    return;
  }

  if (msg.type === 'RUN_INPAINT_BATCH') {
    try {
      const { session, backend } = await ensureSession(msg.model, msg.requestId);
      const spec = MODEL_SPECS[msg.model];
      const backendLabel = backend === 'webgpu' ? 'WebGPU' : 'WASM CPU';

      const results: InpaintCropResult[] = [];
      const transferables: Transferable[] = [];
      const total = msg.jobs.length;

      for (let idx = 0; idx < total; idx += 1) {
        const job = msg.jobs[idx];
        const percent = Math.round(36 + (idx / Math.max(1, total)) * 58);
        post({
          type: 'PROGRESS',
          requestId: msg.requestId,
          backend,
          message: `${spec.label} (${backendLabel}) limpiando recorte ${idx + 1}/${total}...`,
          percent,
        });

        const rgbaBuffer =
          msg.model === 'aot-manga'
            ? await runAotMangaCrop(session, job)
            : await runLamaManga4ChCrop(session, job);

        results.push({ id: job.id, size: job.size, rgbaBuffer });
        transferables.push(rgbaBuffer);
      }

      post(
        {
          type: 'RESULT',
          requestId: msg.requestId,
          backend,
          results,
        },
        transferables,
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error ejecutando el modelo ONNX de limpieza.';
      post({
        type: 'ERROR',
        requestId: msg.requestId,
        error: message,
      });
    }
  }
};
