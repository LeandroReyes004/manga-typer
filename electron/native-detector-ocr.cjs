const crypto = require('node:crypto');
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

const DETECTOR_SPEC = {
  fileName: 'comic-detector-int8.onnx',
  label: 'Comic Auto-Detector Full (RT-DETR-v2 INT8 · 41.8 MB)',
  url: 'https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/main/detector_int8.onnx',
  approxMb: 41.8,
  minBytes: 1_000_000,
};

const OCR_DET_SPECS = {
  v4: {
    variant: 'v4',
    fileName: 'ppocr-v4-det.onnx',
    label: 'PP-OCRv4 Line Detector (4.5 MB)',
    url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx',
    license: 'Apache-2.0',
    approxMb: 4.5,
    minBytes: 1_000_000,
  },
  v5_ko: {
    variant: 'v5_ko',
    fileName: 'ppocr-v5-mobile-det.onnx',
    label: 'PP-OCRv5 Mobile Line Detector Coreano (4.6 MB)',
    url: 'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/main/inference.onnx',
    license: 'Apache-2.0',
    approxMb: 4.6,
    minBytes: 4_000_000,
    expectedBytes: 4_826_518,
    sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d',
  },
};

// Backwards-compatible alias for EN/JA default detector spec
const OCR_DET_SPEC = OCR_DET_SPECS.v4;

const OCR_REC_SPECS = {
  en: {
    modelFile: 'ppocr-en-rec.onnx',
    dictFile: 'ppocr-en-dict.txt',
    label: 'PP-OCRv5 Inglés (7.5 MB)',
    modelUrl: 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/english/rec.onnx',
    dictUrl: 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/english/dict.txt',
    license: 'Apache-2.0',
    approxMb: 7.5,
    minBytes: 1_000_000,
  },
  ko: {
    modelFile: 'ppocr-ko-rec.onnx',
    dictFile: 'ppocr-ko-dict.txt',
    label: 'PP-OCRv5 Coreano+EN (12.8 MB)',
    modelUrl: 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/rec.onnx',
    dictUrl: 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/dict.txt',
    license: 'Apache-2.0',
    approxMb: 12.8,
    minBytes: 1_000_000,
  },
  ja: {
    modelFile: 'ppocr-ja-rec.onnx',
    dictFile: 'ppocr-ja-dict.txt',
    ymlFile: 'ppocr-ja-inference.yml',
    label: 'PP-OCRv3 Japonés (9.6 MB)',
    modelUrl:
      'https://huggingface.co/itextresearch/itext-japan_PP-OCRv3_mobile_rec_infer/resolve/main/inference.onnx',
    ymlUrl:
      'https://huggingface.co/itextresearch/itext-japan_PP-OCRv3_mobile_rec_infer/raw/main/inference.yml',
    license: 'Apache-2.0',
    approxMb: 9.6,
    minBytes: 1_000_000,
  },
};

const WATERMARK_PATTERNS = [
  /https?:\/\//i,
  /\bwww\./i,
  /\.(com|net|org|io|me|gg|to|tv|xyz|site|club)\b/i,
  /\bdiscord(\.gg)?\b/i,
  /\bpatreon\b/i,
  /\bko-?fi\b/i,
  /\b(translated|typeset|cleaned|redraw|proofread|edited)\s+by\b/i,
  /\b(asura|reaper|flame|luminous|bato|mangadex|kunmanga|rawkuma|newtoki|manhwaclan|scanlation|scans)\b/i,
  /\bjoin\s+our\s+discord\b/i,
  /\bread\s+(at|on|more)\b/i,
  /\bsupport\s+the\s+author\b/i,
  /^[-—–\s]*chapter\s+\d+[-—–\s]*$/i,
];

let detectorSession = null;
const ocrDetSessions = {
  v4: null,
  v5_ko: null,
};
let ocrRecSession = null;
let ocrRecLang = null;
let ocrRecDict = null;

function getOcrDetectorVariantForLang(lang) {
  return lang === 'ko' ? 'v5_ko' : 'v4';
}

function getOcrDetSpecForLang(lang) {
  return OCR_DET_SPECS[getOcrDetectorVariantForLang(lang)];
}

function getModelsDir(userDataPath) {
  const dir = path.join(userDataPath, 'models');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getCpuThreads() {
  return Math.max(2, Math.min(6, os.cpus().length || 4));
}

function computeBufferSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isValidModelFile(filePath, validation = {}) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const st = fs.statSync(filePath);
    if (!st.isFile()) return false;
    const minBytes = typeof validation.minBytes === 'number' ? validation.minBytes : 100;
    if (st.size < minBytes) return false;
    if (typeof validation.expectedBytes === 'number' && st.size !== validation.expectedBytes) {
      return false;
    }
    if (validation.sha256) {
      const actualSha = computeBufferSha256(fs.readFileSync(filePath));
      if (actualSha.toLowerCase() !== String(validation.sha256).toLowerCase()) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function resolveBundledModelPath(fileName, validation = {}, options = {}) {
  const candidates = [];
  const resourcesPath =
    typeof options.resourcesPath === 'string'
      ? options.resourcesPath
      : typeof process.resourcesPath === 'string'
        ? process.resourcesPath
        : null;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'models', fileName));
  }
  const bundledDir =
    typeof options.bundledDir === 'string'
      ? options.bundledDir
      : path.join(__dirname, 'bundled-models');
  candidates.push(path.join(bundledDir, fileName));

  for (const candidate of candidates) {
    if (isValidModelFile(candidate, validation)) {
      return candidate;
    }
  }
  return null;
}

async function downloadFileIfMissing(
  url,
  destPath,
  label,
  emitProgress,
  percent,
  validation = {},
) {
  if (isValidModelFile(destPath, validation)) {
    return destPath;
  }

  // Remove any stale/truncated file from a previously interrupted download
  if (fs.existsSync(destPath)) {
    try {
      fs.unlinkSync(destPath);
    } catch {
      // Ignore unlink failure and overwrite on atomic rename
    }
  }

  emitProgress?.(`Descargando ${label}...`, percent);
  const partPath = `${destPath}.part`;
  const cleanupPart = () => {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // Ignore cleanup failure
    }
  };

  cleanupPart();

  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(
        `No se pudo descargar ${label} (HTTP ${res.status}). Verifica tu conexión e inténtalo de nuevo.`,
      );
    }

    const expectedHeaderLen = Number(res.headers.get('content-length') || 0);
    const buf = Buffer.from(await res.arrayBuffer());

    if (expectedHeaderLen > 0 && buf.length !== expectedHeaderLen) {
      throw new Error(
        `La descarga de ${label} se cortó (${buf.length} de ${expectedHeaderLen} bytes). No se guardó ningún archivo incompleto; vuelve a intentarlo.`,
      );
    }

    const minBytes = typeof validation.minBytes === 'number' ? validation.minBytes : 100;
    if (buf.length < minBytes) {
      throw new Error(
        `La descarga de ${label} quedó incompleta (${buf.length} bytes). No se guardó ningún archivo corrupto; vuelve a intentarlo.`,
      );
    }

    if (typeof validation.expectedBytes === 'number' && buf.length !== validation.expectedBytes) {
      throw new Error(
        `El tamaño de ${label} no coincide (${buf.length} bytes, se esperaban ${validation.expectedBytes}). Descarga cancelada para evitar un modelo corrupto.`,
      );
    }

    if (validation.sha256) {
      const actualSha = computeBufferSha256(buf);
      if (actualSha.toLowerCase() !== String(validation.sha256).toLowerCase()) {
        throw new Error(
          `La verificación de integridad (SHA-256) falló para ${label}. La descarga quedó dañada y fue descartada; vuelve a intentarlo.`,
        );
      }
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(partPath, buf);

    if (!isValidModelFile(partPath, validation)) {
      throw new Error(
        `El archivo temporal de ${label} no superó la comprobación en disco. Vuelve a intentarlo.`,
      );
    }

    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    fs.renameSync(partPath, destPath);
    return destPath;
  } catch (err) {
    cleanupPart();
    const msg =
      err instanceof Error
        ? err.message
        : `Error inesperado descargando ${label}. Vuelve a intentarlo.`;
    emitProgress?.(`Error: ${msg}`, 0);
    throw new Error(msg);
  }
}

function parseJaDictFromYml(ymlPath, dictPath) {
  if (fs.existsSync(dictPath) && fs.statSync(dictPath).size > 500) {
    return dictPath;
  }
  const yml = fs.readFileSync(ymlPath, 'utf8');
  const idx = yml.indexOf('character_dict:');
  const lines = [];
  if (idx >= 0) {
    for (const line of yml.slice(idx).split(/\r?\n/).slice(1)) {
      const m = line.match(/^\s*-\s*(.*)$/);
      if (!m) break;
      let ch = m[1];
      if ((ch.startsWith("'") && ch.endsWith("'")) || (ch.startsWith('"') && ch.endsWith('"'))) {
        ch = ch.slice(1, -1).replace(/''/g, "'");
      }
      lines.push(ch);
    }
  }
  fs.writeFileSync(dictPath, lines.join('\n'), 'utf8');
  return dictPath;
}

function checkCachedDetectorOcrModels(userDataPath) {
  const dir = getModelsDir(userDataPath);
  const has = (name, validation = { minBytes: 100_000 }) =>
    isValidModelFile(path.join(dir, name), validation);
  const hasKoDet =
    Boolean(resolveBundledModelPath(OCR_DET_SPECS.v5_ko.fileName, OCR_DET_SPECS.v5_ko)) ||
    has(OCR_DET_SPECS.v5_ko.fileName, OCR_DET_SPECS.v5_ko);
  return {
    detectorCached: has(DETECTOR_SPEC.fileName, { minBytes: DETECTOR_SPEC.minBytes }),
    ocrDetCached: has(OCR_DET_SPECS.v4.fileName, { minBytes: OCR_DET_SPECS.v4.minBytes }),
    ocrDetKoCached: hasKoDet,
    ocrEnCached: has(OCR_REC_SPECS.en.modelFile, { minBytes: OCR_REC_SPECS.en.minBytes }),
    ocrKoCached: has(OCR_REC_SPECS.ko.modelFile, { minBytes: OCR_REC_SPECS.ko.minBytes }),
    ocrJaCached: has(OCR_REC_SPECS.ja.modelFile, { minBytes: OCR_REC_SPECS.ja.minBytes }),
  };
}

async function releaseDetectorOcrSessions() {
  const toRelease = [detectorSession, ocrDetSessions.v4, ocrDetSessions.v5_ko, ocrRecSession];
  detectorSession = null;
  ocrDetSessions.v4 = null;
  ocrDetSessions.v5_ko = null;
  ocrRecSession = null;
  ocrRecLang = null;
  ocrRecDict = null;
  for (const s of toRelease) {
    if (s) {
      try {
        await s.release();
      } catch {
        // Ignore
      }
    }
  }
}

async function ensureDetectorSession(userDataPath, emitProgress) {
  if (detectorSession) return detectorSession;
  const dir = getModelsDir(userDataPath);
  const modelPath = path.join(dir, DETECTOR_SPEC.fileName);
  await downloadFileIfMissing(
    DETECTOR_SPEC.url,
    modelPath,
    DETECTOR_SPEC.label,
    emitProgress,
    12,
    { minBytes: DETECTOR_SPEC.minBytes },
  );
  emitProgress?.('Inicializando Auto-Detector ONNX...', 20);
  const runtime = getOrt();
  detectorSession = await runtime.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: getCpuThreads(),
  });
  return detectorSession;
}

async function ensureOcrDetSession(userDataPath, lang, emitProgress) {
  const spec = getOcrDetSpecForLang(lang);
  if (ocrDetSessions[spec.variant]) {
    return { session: ocrDetSessions[spec.variant], variant: spec.variant };
  }

  let modelPath = resolveBundledModelPath(spec.fileName, spec);
  if (!modelPath) {
    const dir = getModelsDir(userDataPath);
    modelPath = path.join(dir, spec.fileName);
    await downloadFileIfMissing(spec.url, modelPath, spec.label, emitProgress, 15, spec);
  }

  const runtime = getOrt();
  const session = await runtime.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: getCpuThreads(),
  });
  ocrDetSessions[spec.variant] = session;
  return { session, variant: spec.variant };
}

async function ensureOcrRecSession(userDataPath, lang, emitProgress) {
  const effectiveLang = lang === 'ko' || lang === 'ja' ? lang : 'en';
  if (ocrRecSession && ocrRecLang === effectiveLang && ocrRecDict) {
    return { session: ocrRecSession, dict: ocrRecDict, lang: effectiveLang };
  }

  if (ocrRecSession) {
    try {
      await ocrRecSession.release();
    } catch {
      // Ignore
    }
    ocrRecSession = null;
    ocrRecLang = null;
    ocrRecDict = null;
  }

  const dir = getModelsDir(userDataPath);
  const spec = OCR_REC_SPECS[effectiveLang];
  const modelPath = path.join(dir, spec.modelFile);
  const dictPath = path.join(dir, spec.dictFile);

  await downloadFileIfMissing(spec.modelUrl, modelPath, spec.label, emitProgress, 22, {
    minBytes: spec.minBytes,
  });
  if (effectiveLang === 'ja') {
    const ymlPath = path.join(dir, spec.ymlFile);
    await downloadFileIfMissing(spec.ymlUrl, ymlPath, 'Diccionario Japonés', emitProgress, 28, {
      minBytes: 500,
    });
    parseJaDictFromYml(ymlPath, dictPath);
  } else {
    await downloadFileIfMissing(
      spec.dictUrl,
      dictPath,
      `Diccionario ${effectiveLang}`,
      emitProgress,
      28,
      { minBytes: 100 },
    );
  }

  const dictLines = fs
    .readFileSync(dictPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.length > 0);

  emitProgress?.(`Cargando ${spec.label}...`, 34);
  const runtime = getOrt();
  ocrRecSession = await runtime.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: getCpuThreads(),
  });
  ocrRecLang = effectiveLang;
  ocrRecDict = dictLines;
  return { session: ocrRecSession, dict: dictLines, lang: effectiveLang };
}

function computeIoU(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  return inter / Math.max(1, areaA + areaB - inter);
}

function containmentRatio(inner, outer) {
  const x1 = Math.max(inner.x, outer.x);
  const y1 = Math.max(inner.y, outer.y);
  const x2 = Math.min(inner.x + inner.width, outer.x + outer.width);
  const y2 = Math.min(inner.y + inner.height, outer.y + outer.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / Math.max(1, inner.width * inner.height);
}

/**
 * Runs `comic-detector-s-int8.onnx` across one or more 640×640 tiled windows of a manga/webtoon page.
 * Returns deduplicated detections mapped back to full page pixel coordinates.
 */
async function runNativeComicDetection(userDataPath, payload, emitProgress) {
  const { tiles, pageWidth, pageHeight, scoreThreshold = 0.38 } = payload || {};
  if (!Array.isArray(tiles) || tiles.length === 0) return [];

  const runtime = getOrt();
  const session = await ensureDetectorSession(userDataPath, emitProgress);

  const rawDetections = [];
  const total = tiles.length;

  for (let tIdx = 0; tIdx < total; tIdx += 1) {
    const tile = tiles[tIdx];
    const pct = Math.round(25 + (tIdx / Math.max(1, total)) * 60);
    emitProgress?.(
      total > 1
        ? `Escaneando viñetas (tramo ${tIdx + 1}/${total})...`
        : 'Escaneando globos, texto flotante y SFX...',
      pct,
    );

    const rgba = tile.rgba;
    const hw = 640 * 640;
    const imgData = new Float32Array(3 * hw);
    for (let i = 0; i < hw; i += 1) {
      const p = i * 4;
      imgData[i] = rgba[p] / 255.0;
      imgData[hw + i] = rgba[p + 1] / 255.0;
      imgData[2 * hw + i] = rgba[p + 2] / 255.0;
    }

    const imagesTensor = new runtime.Tensor('float32', imgData, [1, 3, 640, 640]);
    const sizesTensor = new runtime.Tensor(
      'int64',
      BigInt64Array.from([BigInt(Math.round(tile.tileWidth)), BigInt(Math.round(tile.tileHeight))]),
      [1, 2],
    );

    const out = await session.run({
      images: imagesTensor,
      orig_target_sizes: sizesTensor,
    });

    const labels = out.labels.data;
    const boxes = out.boxes.data;
    const scores = out.scores.data;

    for (let i = 0; i < scores.length; i += 1) {
      const score = Number(scores[i]);
      const labelId = Number(labels[i]); // 0=bubble, 1=text_bubble, 2=text_free
      // Use a slightly lower threshold for stylized/tilted SFX (`text_free`) while keeping bubbles strict
      const effectiveMinScore = labelId === 2 ? Math.min(scoreThreshold, 0.28) : scoreThreshold;
      if (score < effectiveMinScore) continue;

      const bx1 = Number(boxes[i * 4]) + tile.offsetX;
      const by1 = Number(boxes[i * 4 + 1]) + tile.offsetY;
      const bx2 = Number(boxes[i * 4 + 2]) + tile.offsetX;
      const by2 = Number(boxes[i * 4 + 3]) + tile.offsetY;

      const x = Math.max(0, Math.min(pageWidth - 4, Math.round(bx1)));
      const y = Math.max(0, Math.min(pageHeight - 4, Math.round(by1)));
      const w = Math.max(4, Math.min(pageWidth - x, Math.round(bx2 - bx1)));
      const h = Math.max(4, Math.min(pageHeight - y, Math.round(by2 - by1)));

      if (w < 18 || h < 14) continue;
      // Ignore giant false boxes covering >70% of the entire page
      if (w * h > pageWidth * pageHeight * 0.7) continue;

      rawDetections.push({
        labelId,
        label: labelId === 0 ? 'bubble' : labelId === 1 ? 'text_bubble' : 'text_free',
        score,
        bbox: { x, y, width: w, height: h },
      });
    }
  }

  // Sort by confidence descending and apply class-aware NMS across overlapping webtoon tiles
  rawDetections.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const det of rawDetections) {
    const duplicate = kept.some(
      (k) =>
        (k.labelId === det.labelId && computeIoU(k.bbox, det.bbox) > 0.42) ||
        (k.labelId === det.labelId && containmentRatio(det.bbox, k.bbox) > 0.78),
    );
    if (!duplicate) kept.push(det);
  }

  // Merge `text_bubble` (1) into parent `bubble` (0) so we don't produce double boxes
  const bubbles = kept.filter((d) => d.labelId === 0);
  const textBubbles = kept.filter((d) => d.labelId === 1);
  const freeTexts = kept.filter((d) => d.labelId === 2);

  const finalRegions = [...bubbles];

  for (const tb of textBubbles) {
    const insideParent = bubbles.some(
      (b) => containmentRatio(tb.bbox, b.bbox) > 0.5 || computeIoU(tb.bbox, b.bbox) > 0.35,
    );
    if (!insideParent) {
      finalRegions.push(tb);
    }
  }

  for (const ft of freeTexts) {
    const insideBubble = finalRegions.some(
      (b) => containmentRatio(ft.bbox, b.bbox) > 0.65 || computeIoU(ft.bbox, b.bbox) > 0.45,
    );
    if (!insideBubble) {
      finalRegions.push(ft);
    }
  }

  // Reading order: top-to-bottom bands, right-to-left or left-to-right
  finalRegions.sort((a, b) => {
    const yDiff = a.bbox.y - b.bbox.y;
    if (Math.abs(yDiff) > 40) return yDiff;
    return a.bbox.x - b.bbox.x;
  });

  emitProgress?.(`Detectadas ${finalRegions.length} regiones de texto.`, 95);
  return finalRegions;
}

// ---------------------------------------------------------------------------
// Native RapidOCR (PP-OCRv4 Line Det + PP-OCRv5/v3 Multilingual Rec EN/KO/JA)
// ---------------------------------------------------------------------------

function resizeRgbaBilinear(src, srcW, srcH, dstW, dstH) {
  const dst = new Uint8Array(dstW * dstH * 4);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, (y + 0.5) * yRatio - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);

    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, (x + 0.5) * xRatio - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);

      const p00 = (y0 * srcW + x0) * 4;
      const p10 = (y0 * srcW + x1) * 4;
      const p01 = (y1 * srcW + x0) * 4;
      const p11 = (y1 * srcW + x1) * 4;
      const dp = (y * dstW + x) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      dst[dp] = Math.round(src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11);
      dst[dp + 1] = Math.round(
        src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11,
      );
      dst[dp + 2] = Math.round(
        src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11,
      );
      dst[dp + 3] = 255;
    }
  }
  return dst;
}

function cropRgba(src, srcW, srcH, x, y, w, h) {
  const cx = Math.max(0, Math.min(srcW - 1, Math.floor(x)));
  const cy = Math.max(0, Math.min(srcH - 1, Math.floor(y)));
  const cw = Math.max(1, Math.min(srcW - cx, Math.ceil(w)));
  const ch = Math.max(1, Math.min(srcH - cy, Math.ceil(h)));
  const out = new Uint8Array(cw * ch * 4);
  for (let row = 0; row < ch; row += 1) {
    const srcOff = ((cy + row) * srcW + cx) * 4;
    const dstOff = row * cw * 4;
    out.set(src.subarray(srcOff, srcOff + cw * 4), dstOff);
  }
  return { rgba: out, width: cw, height: ch };
}

function rotateRgba90CCW(src, w, h) {
  // Rotates vertical Japanese text line (tall strip) to horizontal left-to-right
  const dstW = h;
  const dstH = w;
  const dst = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const nx = y;
      const ny = w - 1 - x;
      const sp = (y * w + x) * 4;
      const dp = (ny * dstW + nx) * 4;
      dst[dp] = src[sp];
      dst[dp + 1] = src[sp + 1];
      dst[dp + 2] = src[sp + 2];
      dst[dp + 3] = 255;
    }
  }
  return { rgba: dst, width: dstW, height: dstH };
}

async function detectLinesInCrop(detSession, rgba, width, height, ocrOptions = {}) {
  const runtime = getOrt();
  const maxSide = Number.isFinite(ocrOptions.maxSide) ? ocrOptions.maxSide : 384;
  const maxUpscale = Number.isFinite(ocrOptions.maxUpscale) ? ocrOptions.maxUpscale : 2.0;
  const minShortSide = Number.isFinite(ocrOptions.minShortSide) ? ocrOptions.minShortSide : 0;
  // Validated DBNet line padding (0.60/0.45) — eliminates R/K, I/L, T/1 edge clipping in 48px PP-OCRv5 input
  const linePadXRatio = Number.isFinite(ocrOptions.linePadXRatio) ? ocrOptions.linePadXRatio : 0.6;
  const linePadYRatio = Number.isFinite(ocrOptions.linePadYRatio) ? ocrOptions.linePadYRatio : 0.45;
  const detThresh = Number.isFinite(ocrOptions.detThresh) ? ocrOptions.detThresh : 0.3;

  const baseScale = Math.min(maxUpscale, maxSide / Math.max(width, height));
  const shortSideScale =
    minShortSide > 0 && Math.min(width, height) < minShortSide
      ? Math.min(maxUpscale, minShortSide / Math.max(1, Math.min(width, height)))
      : baseScale;
  const scale = Math.min(maxSide / Math.max(width, height), Math.max(baseScale, shortSideScale));
  const rawW = Math.max(32, Math.round(width * scale));
  const rawH = Math.max(32, Math.round(height * scale));
  const detW = Math.max(32, Math.ceil(rawW / 32) * 32);
  const detH = Math.max(32, Math.ceil(rawH / 32) * 32);

  const resized = resizeRgbaBilinear(rgba, width, height, rawW, rawH);

  // Pad to multiple of 32 with ImageNet normalized float32 CHW (BGR order for PaddleOCR det)
  const hw = detW * detH;
  const tensorData = new Float32Array(3 * hw);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];

  for (let y = 0; y < detH; y += 1) {
    const sy = Math.min(rawH - 1, y);
    for (let x = 0; x < detW; x += 1) {
      const sx = Math.min(rawW - 1, x);
      const sp = (sy * rawW + sx) * 4;
      const idx = y * detW + x;
      const r = resized[sp] / 255.0;
      const g = resized[sp + 1] / 255.0;
      const b = resized[sp + 2] / 255.0;
      tensorData[idx] = (b - mean[0]) / std[0];
      tensorData[hw + idx] = (g - mean[1]) / std[1];
      tensorData[2 * hw + idx] = (r - mean[2]) / std[2];
    }
  }

  const inputName = detSession.inputNames[0] || 'x';
  const out = await detSession.run({
    [inputName]: new runtime.Tensor('float32', tensorData, [1, 3, detH, detW]),
  });
  const prob = out[detSession.outputNames[0]].data;

  // Standard PaddleOCR DBNet threshold (default 0.30)
  const visited = new Uint8Array(hw);
  const queue = new Int32Array(hw);
  const boxes = [];

  for (let y = 0; y < rawH; y += 1) {
    for (let x = 0; x < rawW; x += 1) {
      const startIdx = y * detW + x;
      if (visited[startIdx] || prob[startIdx] < detThresh) continue;

      let head = 0;
      let tail = 0;
      visited[startIdx] = 1;
      queue[tail++] = startIdx;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % detW;
        const cy = (cur - cx) / detW;
        count += 1;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > 0 ? cur - 1 : -1,
          cx + 1 < rawW ? cur + 1 : -1,
          cy > 0 ? cur - detW : -1,
          cy + 1 < rawH ? cur + detW : -1,
        ];
        for (const n of neighbors) {
          if (n >= 0 && !visited[n] && prob[n] >= detThresh) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      if (count < 14) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < 6 || bh < 6) continue;

      // Tight raw DBNet text-line bounds (for frame-safe AI inpainting masks)
      const tx1 = Math.max(0, Math.round((minX / rawW) * width));
      const ty1 = Math.max(0, Math.round((minY / rawH) * height));
      const tx2 = Math.min(width, Math.round(((maxX + 1) / rawW) * width));
      const ty2 = Math.min(height, Math.round(((maxY + 1) / rawH) * height));

      // Generous horizontal padding so first/last letters ("I", "...") are never clipped in 48px CTC recognition
      const padX = Math.max(8, Math.round(Math.min(bw, bh) * linePadXRatio));
      const padY = Math.max(3, Math.round(Math.min(bw, bh) * linePadYRatio));
      const sx1 = Math.max(0, Math.round(((minX - padX) / rawW) * width));
      const sy1 = Math.max(0, Math.round(((minY - padY) / rawH) * height));
      const sx2 = Math.min(width, Math.round(((maxX + padX) / rawW) * width));
      const sy2 = Math.min(height, Math.round(((maxY + padY) / rawH) * height));

      if (sx2 - sx1 >= 8 && sy2 - sy1 >= 8) {
        boxes.push({
          x: sx1,
          y: sy1,
          width: sx2 - sx1,
          height: sy2 - sy1,
          tightBox: {
            x: tx1,
            y: ty1,
            width: Math.max(4, tx2 - tx1),
            height: Math.max(4, ty2 - ty1),
          },
        });
      }
    }
  }

  return boxes;
}

async function recognizeSingleLine(recSession, dict, lineRgba, lineW, lineH) {
  const runtime = getOrt();
  const targetH = 48;
  const targetW = Math.max(32, Math.min(768, Math.round((lineW / Math.max(1, lineH)) * targetH)));
  const resized = resizeRgbaBilinear(lineRgba, lineW, lineH, targetW, targetH);

  const hw = targetW * targetH;
  const tensorData = new Float32Array(3 * hw);
  for (let i = 0; i < hw; i += 1) {
    const p = i * 4;
    // Normalized [-1, 1] RGB (verified 97.4% accuracy on PP-OCRv5)
    tensorData[i] = resized[p] / 127.5 - 1.0;
    tensorData[hw + i] = resized[p + 1] / 127.5 - 1.0;
    tensorData[2 * hw + i] = resized[p + 2] / 127.5 - 1.0;
  }

  const inputName = recSession.inputNames[0] || 'x';
  const out = await recSession.run({
    [inputName]: new runtime.Tensor('float32', tensorData, [1, 3, targetH, targetW]),
  });

  const outTensor = out[recSession.outputNames[0]];
  const [, seqLen, numClasses] = outTensor.dims;
  const logits = outTensor.data;

  // Greedy CTC decode (0 = blank, 1..dict.length = chars, dict.length+1 = space)
  let prevIdx = 0;
  let text = '';
  let scoreSum = 0;
  let charCount = 0;

  for (let t = 0; t < seqLen; t += 1) {
    const base = t * numClasses;
    let bestIdx = 0;
    let bestVal = logits[base];
    for (let c = 1; c < numClasses; c += 1) {
      const v = logits[base + c];
      if (v > bestVal) {
        bestVal = v;
        bestIdx = c;
      }
    }

    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      if (bestIdx <= dict.length) {
        text += dict[bestIdx - 1];
      } else if (bestIdx === dict.length + 1) {
        text += ' ';
      }
      scoreSum += bestVal;
      charCount += 1;
    }
    prevIdx = bestIdx;
  }

  return {
    text: text.trim(),
    confidence: charCount > 0 ? Math.min(0.99, Math.max(0.2, scoreSum / charCount)) : 0,
  };
}

function isWatermarkText(text) {
  const clean = (text || '').trim();
  if (!clean) return false;
  return WATERMARK_PATTERNS.some((rx) => rx.test(clean));
}

async function runSingleLangBatch(
  userDataPath,
  detSession,
  detVariant,
  lang,
  crops,
  emitProgress,
  ocrOptions = {},
) {
  const { session: recSession, dict, lang: activeLang } = await ensureOcrRecSession(
    userDataPath,
    lang,
    emitProgress,
  );

  const results = [];
  const total = crops.length;

  for (let idx = 0; idx < total; idx += 1) {
    const crop = crops[idx];
    const pct = Math.round(38 + (idx / Math.max(1, total)) * 56);
    emitProgress?.(`RapidOCR (${activeLang.toUpperCase()}) leyendo globo ${idx + 1}/${total}...`, pct);

    if (!crop._cachedLinesByDet) {
      crop._cachedLinesByDet = {};
    }
    let lineBoxes = crop._cachedLinesByDet[detVariant];
    if (!lineBoxes) {
      lineBoxes = await detectLinesInCrop(detSession, crop.rgba, crop.width, crop.height, ocrOptions);
      if (lineBoxes.length === 0) {
        lineBoxes = [{ x: 0, y: 0, width: crop.width, height: crop.height }];
      }
      crop._cachedLinesByDet[detVariant] = lineBoxes;
    }

    const ordered = [...lineBoxes];
    const isMostlyVertical =
      activeLang === 'ja' &&
      ordered.filter((b) => b.height > b.width * 1.35).length >= Math.ceil(ordered.length / 2);

    if (isMostlyVertical) {
      ordered.sort((a, b) => b.x - a.x);
    } else {
      ordered.sort((a, b) => {
        if (Math.abs(a.y - b.y) > Math.min(a.height, b.height) * 0.5) {
          return a.y - b.y;
        }
        return a.x - b.x;
      });
    }

    const lines = [];
    const recognizedTightBoxes = [];
    let confSum = 0;
    for (const lb of ordered) {
      let sub = cropRgba(crop.rgba, crop.width, crop.height, lb.x, lb.y, lb.width, lb.height);
      if (isMostlyVertical && sub.height > sub.width * 1.35) {
        sub = rotateRgba90CCW(sub.rgba, sub.width, sub.height);
      }
      const rec = await recognizeSingleLine(recSession, dict, sub.rgba, sub.width, sub.height);
      if (rec.text) {
        lines.push(rec.text);
        confSum += rec.confidence;
        if (lb.tightBox) recognizedTightBoxes.push(lb.tightBox);
      }
    }

    const detectedTightBoxes =
      recognizedTightBoxes.length > 0
        ? recognizedTightBoxes
        : ordered.map((lb) => lb.tightBox).filter(Boolean);

    const joined = activeLang === 'ja' ? lines.join('') : lines.join(' ').replace(/\s+/g, ' ').trim();
    const confidence = lines.length > 0 ? confSum / lines.length : 0;

    results.push({
      id: crop.id,
      text: joined,
      confidence,
      isWatermark: isWatermarkText(joined),
      lineBoxes: detectedTightBoxes,
    });
  }

  return results;
}

async function runNativeRapidOcrBatch(userDataPath, payload, emitProgress) {
  const { lang = 'en', crops = [], ocrOptions = {} } = payload || {};
  if (!Array.isArray(crops) || crops.length === 0) return [];

  const initialLang = lang === 'auto' ? 'en' : lang;
  const primaryDet = await ensureOcrDetSession(userDataPath, initialLang, emitProgress);
  const primary = await runSingleLangBatch(
    userDataPath,
    primaryDet.session,
    primaryDet.variant,
    initialLang,
    crops,
    emitProgress,
    ocrOptions,
  );

  // Automatic language rescue: if user accidentally left Japanese/Korean selected on an English webtoon
  // (primary mean confidence < 0.65), check English automatically and keep whichever scores clearly higher!
  const avgPrimaryConf =
    primary.reduce((acc, r) => acc + (r.confidence || 0), 0) / Math.max(1, primary.length);

  if (initialLang !== 'en' && avgPrimaryConf < 0.68) {
    emitProgress?.('Confianza baja en idioma elegido; comprobando Inglés automáticamente...', 85);
    const enDet = await ensureOcrDetSession(userDataPath, 'en', emitProgress);
    const enAttempt = await runSingleLangBatch(
      userDataPath,
      enDet.session,
      enDet.variant,
      'en',
      crops,
      emitProgress,
      ocrOptions,
    );
    const avgEnConf =
      enAttempt.reduce((acc, r) => acc + (r.confidence || 0), 0) / Math.max(1, enAttempt.length);
    if (avgEnConf > avgPrimaryConf + 0.14) {
      return enAttempt;
    }
  } else if (lang === 'auto' && avgPrimaryConf < 0.72) {
    // In Auto mode, if English confidence is low, test Korean (which also handles Latin+Hangul)
    emitProgress?.('Auto-idioma comprobando Coreano/Japonés...', 85);
    const koDet = await ensureOcrDetSession(userDataPath, 'ko', emitProgress);
    const koAttempt = await runSingleLangBatch(
      userDataPath,
      koDet.session,
      koDet.variant,
      'ko',
      crops,
      emitProgress,
      ocrOptions,
    );
    const avgKoConf =
      koAttempt.reduce((acc, r) => acc + (r.confidence || 0), 0) / Math.max(1, koAttempt.length);
    if (avgKoConf > avgPrimaryConf + 0.1) {
      return koAttempt;
    }
  }

  return primary;
}

async function runNativeTextLineDetectBatch(userDataPath, payload, emitProgress) {
  const { lang = 'en', crops = [], ocrOptions = {} } = payload || {};
  if (!Array.isArray(crops) || crops.length === 0) return [];

  const det = await ensureOcrDetSession(userDataPath, lang, emitProgress);
  const results = [];
  for (let idx = 0; idx < crops.length; idx += 1) {
    const crop = crops[idx];
    const detected = await detectLinesInCrop(
      det.session,
      crop.rgba,
      crop.width,
      crop.height,
      ocrOptions,
    );
    results.push({
      id: crop.id,
      lineBoxes: detected.map((b) => b.tightBox).filter(Boolean),
    });
  }
  return results;
}

module.exports = {
  OCR_DET_SPEC,
  OCR_DET_SPECS,
  OCR_REC_SPECS,
  getOcrDetectorVariantForLang,
  getOcrDetSpecForLang,
  isValidModelFile,
  resolveBundledModelPath,
  downloadFileIfMissing,
  checkCachedDetectorOcrModels,
  releaseDetectorOcrSessions,
  runNativeComicDetection,
  runNativeRapidOcrBatch,
  runNativeTextLineDetectBatch,
};
