const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let ort = null;
function getOrt() {
  if (!ort) {
    ort = require('onnxruntime-node');
  }
  return ort;
}

const MODEL_SPECS = {
  'lama-manga-fp16': {
    fileName: 'lama-manga_fp16.onnx',
    label: 'LaMa-Manga FP16 (Nativo C++)',
    url: 'https://huggingface.co/Liiesl/lama-manga-onnx-quant/resolve/main/lama-manga_fp16.onnx',
    approxMb: 104,
  },
  'aot-manga': {
    fileName: 'aot.onnx',
    label: 'AOT-Manga (Nativo C++)',
    url: 'https://huggingface.co/ogkalu/aot-inpainting/resolve/main/aot.onnx',
    approxMb: 22,
  },
  'lama-manga-int8': {
    fileName: 'lama-manga_int8.onnx',
    label: 'LaMa-Manga INT8 (Nativo C++)',
    url: 'https://huggingface.co/Liiesl/lama-manga-onnx-quant/resolve/main/lama-manga_int8.onnx',
    approxMb: 57,
  },
};

let activeSession = null;
let activeModelId = null;

function getModelsDir(userDataPath) {
  const dir = path.join(userDataPath, 'models');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getModelPath(userDataPath, modelId) {
  const spec = MODEL_SPECS[modelId] || MODEL_SPECS['lama-manga-int8'];
  return path.join(getModelsDir(userDataPath), spec.fileName);
}

function checkCachedModels(userDataPath) {
  const isReady = (id) => {
    try {
      const p = getModelPath(userDataPath, id);
      return fs.existsSync(p) && fs.statSync(p).size > 5_000_000;
    } catch {
      return false;
    }
  };
  return {
    lamaMangaFp16Cached: isReady('lama-manga-fp16'),
    aotMangaCached: isReady('aot-manga'),
    lamaMangaInt8Cached: isReady('lama-manga-int8'),
  };
}

async function releaseSession() {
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

async function clearCachedModels(userDataPath) {
  await releaseSession();
  const dir = getModelsDir(userDataPath);
  for (const spec of Object.values(MODEL_SPECS)) {
    const p = path.join(dir, spec.fileName);
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
      if (fs.existsSync(`${p}.part`)) fs.unlinkSync(`${p}.part`);
    } catch {
      // Ignore unlink errors
    }
  }
  return checkCachedModels(userDataPath);
}

async function ensureModelFile(userDataPath, modelId, emitProgress) {
  const spec = MODEL_SPECS[modelId] || MODEL_SPECS['lama-manga-int8'];
  const filePath = getModelPath(userDataPath, modelId);

  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 5_000_000) {
    emitProgress(`Cargando ${spec.label} desde disco...`, 18);
    return filePath;
  }

  emitProgress(`Descargando ${spec.label} (~${spec.approxMb} MB, solo 1 vez)...`, 6);

  const response = await fetch(spec.url);
  if (!response.ok) {
    throw new Error(`Error descargando ${spec.label} (HTTP ${response.status}).`);
  }

  const totalBytes =
    Number(response.headers.get('content-length')) || spec.approxMb * 1024 * 1024;
  const partPath = `${filePath}.part`;
  const writeStream = fs.createWriteStream(partPath);

  try {
    const reader = response.body?.getReader();
    if (reader) {
      let received = 0;
      let lastReport = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          writeStream.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          received += value.byteLength;
          const now = Date.now();
          if (now - lastReport > 200) {
            lastReport = now;
            const mbDone = (received / (1024 * 1024)).toFixed(1);
            const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
            const frac = Math.min(1, received / Math.max(1, totalBytes));
            emitProgress(
              `Descargando ${spec.label}: ${mbDone} / ${mbTotal} MB...`,
              Math.round(6 + frac * 24),
            );
          }
        }
      }
    } else {
      const buf = Buffer.from(await response.arrayBuffer());
      writeStream.write(buf);
    }

    await new Promise((resolve, reject) => {
      writeStream.end((err) => (err ? reject(err) : resolve()));
    });

    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    fs.renameSync(partPath, filePath);
    return filePath;
  } catch (err) {
    try {
      writeStream.destroy();
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

async function ensureSession(userDataPath, modelId, emitProgress) {
  if (activeSession && activeModelId === modelId) {
    return activeSession;
  }

  await releaseSession();
  const modelPath = await ensureModelFile(userDataPath, modelId, emitProgress);
  const spec = MODEL_SPECS[modelId] || MODEL_SPECS['lama-manga-int8'];

  emitProgress(`Inicializando motor C++ nativo para ${spec.label}...`, 32);
  const runtime = getOrt();
  const threads = Math.max(2, Math.min(8, os.cpus().length || 4));

  const session = await runtime.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: threads,
  });

  activeSession = session;
  activeModelId = modelId;
  return session;
}

function clampByte(v) {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

async function runLamaManga4Ch(session, job) {
  const runtime = getOrt();
  const size = job.size;
  const hw = size * size;
  const rgba = job.imageRgba;
  const maskIn = job.maskAlpha;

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

  const inputName = session.inputNames[0] || 'input';
  const inputTensor = new runtime.Tensor('float32', packed, [1, 4, size, size]);
  const results = await session.run({ [inputName]: inputTensor });
  const outName = session.outputNames[0] || 'output';
  const outData = results[outName].data;

  let maxSample = 0;
  const step = Math.max(1, Math.floor(outData.length / 2048));
  for (let i = 0; i < outData.length; i += step) {
    if (outData[i] > maxSample) maxSample = outData[i];
  }
  const scale = maxSample <= 2.0 ? 255 : 1;

  const outRgba = new Uint8Array(hw * 4);
  for (let i = 0; i < hw; i += 1) {
    const p = i * 4;
    outRgba[p] = clampByte(outData[i] * scale);
    outRgba[p + 1] = clampByte(outData[hw + i] * scale);
    outRgba[p + 2] = clampByte(outData[2 * hw + i] * scale);
    outRgba[p + 3] = 255;
  }

  return outRgba;
}

/**
 * AOT-GAN Manga Inpainting (`ogkalu/aot-inpainting/aot.onnx` from manga-image-translator):
 *  - Verified preprocessing:
 *      image: float32 [1, 3, H, W], ((pixel / 127.5) - 1.0) * (1.0 - mask)  (hole = 0.0)
 *      mask:  float32 [1, 1, H, W], 1.0 = hole to fill, 0.0 = keep
 *  - Output `inpainted`: float32 [1, 3, H, W] in [-1.0, 1.0] -> clamp((v + 1.0) * 127.5, 0, 255)
 */
async function runAotManga(session, job) {
  const runtime = getOrt();
  const size = job.size;
  const hw = size * size;
  const rgba = job.imageRgba;
  const maskIn = job.maskAlpha;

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

  const imageName = session.inputNames[0] || 'image';
  const maskName = session.inputNames[1] || 'mask';
  const imageTensor = new runtime.Tensor('float32', imageChw, [1, 3, size, size]);
  const maskTensor = new runtime.Tensor('float32', maskChw, [1, 1, size, size]);

  const results = await session.run({
    [imageName]: imageTensor,
    [maskName]: maskTensor,
  });

  const outName = session.outputNames[0] || 'inpainted';
  const outData = results[outName].data;

  const outRgba = new Uint8Array(hw * 4);
  for (let i = 0; i < hw; i += 1) {
    const p = i * 4;
    outRgba[p] = clampByte((outData[i] + 1.0) * 127.5);
    outRgba[p + 1] = clampByte((outData[hw + i] + 1.0) * 127.5);
    outRgba[p + 2] = clampByte((outData[2 * hw + i] + 1.0) * 127.5);
    outRgba[p + 3] = 255;
  }

  return outRgba;
}

async function runNativeInpaintBatch(userDataPath, modelId, jobs, emitProgress) {
  const spec = MODEL_SPECS[modelId] || MODEL_SPECS['lama-manga-fp16'];
  const session = await ensureSession(userDataPath, modelId, emitProgress);

  const results = [];
  const total = jobs.length;

  for (let idx = 0; idx < total; idx += 1) {
    const job = jobs[idx];
    const percent = Math.round(38 + (idx / Math.max(1, total)) * 56);
    emitProgress(`${spec.label} reconstruyendo recorte ${idx + 1}/${total}...`, percent);

    const rgba =
      modelId === 'aot-manga'
        ? await runAotManga(session, job)
        : await runLamaManga4Ch(session, job);

    results.push({ id: job.id, size: job.size, rgba });
  }

  return {
    backend: 'native-cpu',
    results,
  };
}

module.exports = {
  checkCachedModels,
  clearCachedModels,
  releaseSession,
  runNativeInpaintBatch,
};
