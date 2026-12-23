/**
 * RapidOCR English Benchmark Harness (MIT / zero external deps — runs in Electron + onnxruntime-node)
 *
 * Reads a user's external test folder (default: `c:\pst\ocr-pruebas`, NEVER copied into repo)
 * containing page images + a corrected `.mtyper-layout.json` file as ground truth.
 *
 * Automatically splits pages into:
 *  - DEV set (for baseline + isolated parameter experiments)
 *  - VAL set (last 2-3 pages held out strictly for final validation, never used to pick parameters)
 *
 * Usage:
 *   npm run bench:ocr -- --dir "C:\pst\ocr-pruebas" --mode baseline
 *   npm run bench:ocr -- --dir "C:\pst\ocr-pruebas" --mode sweep
 *   npm run bench:ocr -- --dir "C:\pst\ocr-pruebas" --mode validate --max-side 640
 */

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const nativeDetectorOcr = require('../electron/native-detector-ocr.cjs');

// Prevent Electron from quitting automatically when our hidden decoder BrowserWindow closes
app.on('window-all-closed', (e) => e.preventDefault());

function parseArgs(argv) {
  const args = {
    dir: 'C:\\pst\\ocr-pruebas',
    layout: '',
    mode: 'baseline', // 'baseline' | 'sweep' | 'validate'
    lang: 'en',
    valCount: null, // auto: 3 if >=9 pages, 2 if >=4 pages, 0 otherwise
    maxSide: 384,
    maxUpscale: 2.0,
    minShortSide: 0,
    cropPad: 8,
    linePadX: 0.6,
    linePadY: 0.45,
    saveCropsDir: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--dir' && next) { args.dir = next; i += 1; }
    else if (a === '--layout' && next) { args.layout = next; i += 1; }
    else if (a === '--mode' && next) { args.mode = next; i += 1; }
    else if (a === '--lang' && next) { args.lang = next; i += 1; }
    else if (a === '--val-count' && next) { args.valCount = Number(next); i += 1; }
    else if (a === '--max-side' && next) { args.maxSide = Number(next); i += 1; }
    else if (a === '--max-upscale' && next) { args.maxUpscale = Number(next); i += 1; }
    else if (a === '--min-short-side' && next) { args.minShortSide = Number(next); i += 1; }
    else if (a === '--crop-pad' && next) { args.cropPad = Number(next); i += 1; }
    else if (a === '--line-pad-x' && next) { args.linePadX = Number(next); i += 1; }
    else if (a === '--line-pad-y' && next) { args.linePadY = Number(next); i += 1; }
    else if (a === '--save-crops' && next) { args.saveCropsDir = next; i += 1; }
  }
  return args;
}

function normalizeText(s, lang = 'en') {
  const nfc = String(s || '').normalize('NFC');
  const base = nfc
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/\s+/g, ' ')
    .trim();
  return lang === 'en' ? base.toLowerCase() : base;
}

function stripSpacesAndPunct(s, lang = 'en') {
  return normalizeText(s, lang).replace(/[\s\p{P}\p{S}]+/gu, '');
}

function stripPunctOnly(s, lang = 'en') {
  return normalizeText(s, lang)
    .replace(/[\p{P}\p{S}]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPunctOnly(s, lang = 'en') {
  return normalizeText(s, lang).replace(/[^\p{P}\p{S}]+/gu, '');
}

/**
 * Separates character errors cleanly into:
 *  - letterDist / letterRef: Hangul / alphabetic / digit edits only (ignoring spaces & punctuation)
 *  - spaceDist: space insertion/deletion errors (comparing without punctuation, minus letter edits)
 *  - punctDist: punctuation errors (missing `...`, `.`, `,`, `?`, `!`, etc.)
 */
function decomposeTextErrors(expected, actual, lang = 'en') {
  const expFull = normalizeText(expected, lang);
  const actFull = normalizeText(actual, lang);
  const fullDist = levenshtein(expFull, actFull);

  const expLetters = stripSpacesAndPunct(expected, lang);
  const actLetters = stripSpacesAndPunct(actual, lang);
  const letterDist = levenshtein(expLetters, actLetters);

  const expNoPunct = stripPunctOnly(expected, lang);
  const actNoPunct = stripPunctOnly(actual, lang);
  const noPunctDist = levenshtein(expNoPunct, actNoPunct);
  const spaceDist = Math.max(0, noPunctDist - letterDist);

  const expPunct = extractPunctOnly(expected, lang);
  const actPunct = extractPunctOnly(actual, lang);
  const punctDist = levenshtein(expPunct, actPunct);

  return {
    expFull,
    actFull,
    fullDist,
    fullRefLen: Math.max(1, expFull.length),
    letterDist,
    letterRefLen: Math.max(1, expLetters.length),
    spaceDist,
    spaceRefCount: (expNoPunct.match(/ /g) || []).length,
    punctDist,
    punctRefLen: expPunct.length,
  };
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Int32Array(b.length + 1);
  let curr = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length];
}

function findLayoutFiles(dirPath, explicitLayout) {
  if (explicitLayout) {
    return [explicitLayout];
  }
  const files = fs.readdirSync(dirPath);
  const layouts = files
    .filter((f) => f.toLowerCase().endsWith('.mtyper-layout.json') || f.toLowerCase().endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return layouts.map((f) => path.join(dirPath, f));
}

function buildImageLookup(dirPath) {
  const map = new Map();
  const walk = (current) => {
    for (const d of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, d.name);
      if (d.isDirectory()) {
        walk(full);
      } else if (d.isFile() && /\.(png|jpe?g|webp|bmp)$/i.test(d.name)) {
        const key = d.name.toLowerCase();
        if (!map.has(key)) map.set(key, full);
        const stem = path.parse(d.name).name.toLowerCase();
        if (!map.has(stem)) map.set(stem, full);
      }
    }
  };
  walk(dirPath);
  return map;
}

function loadDataset(dirPath, explicitLayout, valCountArg) {
  if (!fs.existsSync(dirPath)) {
    throw new Error(`La carpeta de pruebas no existe todavía: ${dirPath}`);
  }
  const layoutFiles = findLayoutFiles(dirPath, explicitLayout);
  if (layoutFiles.length === 0) {
    throw new Error(`No se encontró ningún archivo .mtyper-layout.json en ${dirPath}`);
  }

  const imageMap = buildImageLookup(dirPath);
  const allPages = [];
  const excludedItems = [];
  const undetectedSfx = [];

  for (const lf of layoutFiles) {
    const raw = JSON.parse(fs.readFileSync(lf, 'utf8'));
    if (!raw || raw.kind !== 'manga-typer-script-layout' || !Array.isArray(raw.pages)) {
      continue;
    }
    if (Array.isArray(raw.undetectedSfx)) {
      undetectedSfx.push(...raw.undetectedSfx);
    }
    for (const p of raw.pages) {
      const fileName = String(p.fileName || '').trim();
      const stem = path.parse(fileName).name.toLowerCase();
      const imagePath = imageMap.get(fileName.toLowerCase()) || imageMap.get(stem);
      if (!imagePath) {
        console.warn(`[AVISO] Imagen no encontrada para página "${fileName}" en ${dirPath} — omitida.`);
        continue;
      }
      const rawItems = Array.isArray(p.items) ? p.items : [];
      const items = [];
      rawItems.forEach((it, idx) => {
        if (!it || !it.bbox) return;
        const label = it.code ? `${fileName}#${it.bubbleNumber ?? idx + 1}[${it.code}]` : `${fileName}#${it.bubbleNumber ?? idx + 1}`;
        if (it.excludeFromBenchmark) {
          excludedItems.push({ id: label, reason: it.excludeReason || 'excluido' });
          return;
        }
        if (String(it.sourceText || '').trim().length === 0) return;
        items.push({
          id: label,
          code: it.code || '',
          pageFile: fileName,
          bubbleNumber: it.bubbleNumber ?? idx + 1,
          role: it.role || 'dialogue',
          bbox: it.bbox,
          expectedText: String(it.sourceText || '').trim(),
          layoutImageWidth: Number(p.imageWidth) || 0,
          layoutImageHeight: Number(p.imageHeight) || 0,
        });
      });
      if (items.length > 0) {
        allPages.push({ fileName, imagePath, items });
      }
    }
  }

  if (allPages.length === 0) {
    throw new Error(
      `No se cargaron páginas válidas con imágenes y globos con sourceText en ${dirPath}.`,
    );
  }

  let valCount = valCountArg;
  if (valCount === null || !Number.isFinite(valCount)) {
    valCount = allPages.length >= 9 ? 3 : allPages.length >= 4 ? 2 : 0;
  }
  valCount = Math.max(0, Math.min(Math.max(0, allPages.length - 1), valCount));

  const devPages = valCount > 0 ? allPages.slice(0, allPages.length - valCount) : allPages;
  const valPages = valCount > 0 ? allPages.slice(allPages.length - valCount) : [];

  return { layoutFiles, allPages, devPages, valPages, excludedItems, undetectedSfx };
}

function countSpecificConfusions(expected, actual) {
  const a = normalizeText(expected);
  const b = normalizeText(actual);
  // Align strings with simple DP backtrace to count exact R<->K, I<->L, T<->1 substitutions
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  let rk = 0;
  let il = 0;
  let t1 = 0;
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    const cost = a[i - 1] === b[j - 1] ? 0 : 1;
    if (dp[i][j] === dp[i - 1][j - 1] + cost) {
      if (cost === 1) {
        const pair = [a[i - 1], b[j - 1]].sort().join('');
        if (pair === 'kr') rk += 1;
        else if (pair === 'il' || pair === '1i' || pair === '1l') il += 1;
        else if (pair === '1t') t1 += 1;
      }
      i -= 1;
      j -= 1;
    } else if (dp[i][j] === dp[i - 1][j] + 1) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return { rk, il, t1 };
}

async function decodeCropsForPage(win, page, cropPad) {
  const buf = fs.readFileSync(page.imagePath);
  const ext = path.extname(page.imagePath).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.bmp'
          ? 'image/bmp'
          : 'image/jpeg';
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;

  const cropSpecs = page.items.map((it) => ({
    id: it.id,
    bbox: it.bbox,
    layoutImageWidth: it.layoutImageWidth,
    layoutImageHeight: it.layoutImageHeight,
  }));

  const res = await win.webContents.executeJavaScript(`
    (async () => {
      const img = new Image();
      img.src = ${JSON.stringify(dataUrl)};
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Error decodificando imagen'));
      });
      const imgW = img.naturalWidth;
      const imgH = img.naturalHeight;
      const cropPad = ${Number(cropPad)};
      const specs = ${JSON.stringify(cropSpecs)};
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const out = [];
      for (const item of specs) {
        const sxScale =
          item.layoutImageWidth > 0 && Math.abs(imgW / item.layoutImageWidth - 1) > 0.005
            ? imgW / item.layoutImageWidth
            : 1;
        const syScale =
          item.layoutImageHeight > 0 && Math.abs(imgH / item.layoutImageHeight - 1) > 0.005
            ? imgH / item.layoutImageHeight
            : 1;
        const bx = item.bbox.x * sxScale;
        const by = item.bbox.y * syScale;
        const bw = item.bbox.width * sxScale;
        const bh = item.bbox.height * syScale;
        const sx = Math.max(0, Math.min(imgW - 4, Math.floor(bx - cropPad)));
        const sy = Math.max(0, Math.min(imgH - 4, Math.floor(by - cropPad)));
        const sw = Math.max(4, Math.min(imgW - sx, Math.ceil(bw + cropPad * 2)));
        const sh = Math.max(4, Math.min(imgH - sy, Math.ceil(bh + cropPad * 2)));
        c.width = sw;
        c.height = sh;
        ctx.clearRect(0, 0, sw, sh);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        const bytes = ctx.getImageData(0, 0, sw, sh).data;
        let bin = '';
        const chunk = 0x8000;
        for (let k = 0; k < bytes.length; k += chunk) {
          bin += String.fromCharCode.apply(null, bytes.subarray(k, k + chunk));
        }
        out.push({ id: item.id, width: sw, height: sh, rgbaB64: btoa(bin) });
      }
      return out;
    })();
  `);

  return res.map((r) => {
    const rawBuf = Buffer.from(r.rgbaB64, 'base64');
    return {
      id: r.id,
      width: r.width,
      height: r.height,
      rgba: new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength),
    };
  });
}

function hasEnglishTextAnomaly(text) {
  const clean = String(text || '').trim();
  if (!clean) return true;
  // Long glued token with no spaces (e.g. HOWVOURRELAIIONSHIFWOULDAveBeeN)
  if (clean.split(/\s+/).some((tok) => tok.length >= 18 && /^[A-Za-z0-9]+$/.test(tok))) return true;
  // Mixed-case inside a single word (e.g. SOWEIINESIWoNder, FTiHAlINd)
  if (/[a-z][A-Z][a-z]|[A-Z]{2,}[a-z]+[A-Z]/.test(clean)) return true;
  // Digit glued inside alphabetic word (e.g. 2em30., 2emBl.)
  if (/[A-Za-z]\d+[A-Za-z]|\d+[A-Za-z]{2,}/.test(clean)) return true;
  return false;
}

async function evaluateConfig(userDataPath, win, pages, cropCache, lang, cfg) {
  const padKey = String(cfg.cropPad);
  let baseCrops = cropCache.get(padKey);
  if (!baseCrops) {
    baseCrops = [];
    for (const page of pages) {
      const pageCrops = await decodeCropsForPage(win, page, cfg.cropPad);
      baseCrops.push(...pageCrops);
    }
    cropCache.set(padKey, baseCrops);
  }

  // Fresh shallow copies without `_cachedLines` so each experiment re-runs line detection cleanly
  const crops = baseCrops.map((c) => ({
    id: c.id,
    width: c.width,
    height: c.height,
    rgba: c.rgba,
  }));

  const itemMeta = new Map();
  for (const page of pages) {
    for (const item of page.items) {
      itemMeta.set(item.id, item);
    }
  }

  const t0 = performance.now();
  const ocrResults = await nativeDetectorOcr.runNativeRapidOcrBatch(
    userDataPath,
    {
      lang,
      crops,
      ocrOptions: {
        maxSide: cfg.maxSide,
        maxUpscale: cfg.maxUpscale,
        minShortSide: cfg.minShortSide,
        linePadXRatio: cfg.linePadX,
        linePadYRatio: cfg.linePadY,
      },
    },
    null,
  );
  const elapsedMs = performance.now() - t0;

  let exactNorm = 0;
  let exactStrict = 0;
  let exactLetters = 0;
  let totalEditDist = 0;
  let totalRefChars = 0;
  let totalLetterDist = 0;
  let totalLetterRefChars = 0;
  let totalSpaceDist = 0;
  let totalSpaceRef = 0;
  let totalPunctDist = 0;
  let totalPunctRef = 0;
  let emptyCount = 0;
  let rkTotal = 0;
  let ilTotal = 0;
  let t1Total = 0;
  const rows = [];

  for (const res of ocrResults) {
    const meta = itemMeta.get(res.id);
    if (!meta) continue;
    const dec = decomposeTextErrors(meta.expectedText, res.text || '', lang);
    const cer = dec.fullDist / dec.fullRefLen;
    const letterCer = dec.letterDist / dec.letterRefLen;
    const conf = lang === 'en' ? countSpecificConfusions(meta.expectedText, res.text || '') : { rk: 0, il: 0, t1: 0 };

    if (dec.expFull === dec.actFull) exactNorm += 1;
    if (meta.expectedText.normalize('NFC').trim() === String(res.text || '').normalize('NFC').trim()) {
      exactStrict += 1;
    }
    if (dec.letterDist === 0) exactLetters += 1;
    if (!dec.actFull) emptyCount += 1;

    totalEditDist += dec.fullDist;
    totalRefChars += dec.fullRefLen;
    totalLetterDist += dec.letterDist;
    totalLetterRefChars += dec.letterRefLen;
    totalSpaceDist += dec.spaceDist;
    totalSpaceRef += dec.spaceRefCount;
    totalPunctDist += dec.punctDist;
    totalPunctRef += dec.punctRefLen;
    rkTotal += conf.rk;
    ilTotal += conf.il;
    t1Total += conf.t1;

    rows.push({
      id: res.id,
      role: meta.role,
      expected: meta.expectedText,
      actual: res.text || '',
      confidence: Number(res.confidence || 0),
      dist: dec.fullDist,
      cer,
      letterDist: dec.letterDist,
      letterCer,
      spaceDist: dec.spaceDist,
      punctDist: dec.punctDist,
      exact: dec.expFull === dec.actFull,
      exactLetters: dec.letterDist === 0,
      anomaly: lang === 'en' ? hasEnglishTextAnomaly(res.text || '') : !dec.actFull,
      confusions: conf,
    });
  }

  const totalBubbles = rows.length;
  const overallCer = totalRefChars > 0 ? totalEditDist / totalRefChars : 0;
  const overallLetterCer = totalLetterRefChars > 0 ? totalLetterDist / totalLetterRefChars : 0;

  return {
    name: cfg.name,
    cfg,
    totalBubbles,
    exactNorm,
    exactStrict,
    exactLetters,
    exactRate: totalBubbles > 0 ? exactNorm / totalBubbles : 0,
    cer: overallCer,
    letterCer: overallLetterCer,
    totalEditDist,
    totalRefChars,
    totalLetterDist,
    totalLetterRefChars,
    totalSpaceDist,
    totalSpaceRef,
    totalPunctDist,
    totalPunctRef,
    emptyCount,
    rkTotal,
    ilTotal,
    t1Total,
    elapsedMs,
    msPerBubble: totalBubbles > 0 ? elapsedMs / totalBubbles : 0,
    rows,
  };
}

function printThresholdAnalysis(rows) {
  console.log('\n=== CALIBRACIÓN DE UMBRAL "OCR DUDOSO" (medido en DEV) ===');
  console.log('Definición de lectura mala = CER > 10% (no exacta o con error relevante)');
  const badRows = rows.filter((r) => !r.exact && r.cer > 0.1);
  const goodRows = rows.filter((r) => r.exact || r.cer <= 0.05);
  console.log(`Total globos: ${rows.length} | Malas (CER>10%): ${badRows.length} | Buenas (CER<=5%): ${goodRows.length}\n`);
  console.log('| Regla / Umbral | Malas detectadas (TP) | Malas escapadas (FN) | Buenas marcadas por error (FP) |');
  console.log('| :--- | :---: | :---: | :---: |');

  for (const thr of [0.65, 0.70, 0.75, 0.80, 0.85, 0.90, 0.95]) {
    const tp = badRows.filter((r) => r.confidence < thr || !r.actual.trim()).length;
    const fn = badRows.length - tp;
    const fp = goodRows.filter((r) => r.confidence < thr || !r.actual.trim()).length;
    console.log(`| conf < ${thr.toFixed(2)} | ${tp}/${badRows.length} | ${fn} | ${fp}/${goodRows.length} |`);
  }

  for (const thr of [0.75, 0.80, 0.85, 0.90]) {
    const pred = (r) => r.confidence < thr || !r.actual.trim() || r.anomaly;
    const tp = badRows.filter(pred).length;
    const fn = badRows.length - tp;
    const fp = goodRows.filter(pred).length;
    console.log(`| conf < ${thr.toFixed(2)} OR anomalía | ${tp}/${badRows.length} | ${fn} | ${fp}/${goodRows.length} |`);
  }
}

app.whenReady().then(async () => {
  try {
    const args = parseArgs(process.argv.slice(2));
    // Match main desktop app's userData model cache folder
    const userDataPath = path.join(app.getPath('appData'), 'manga-typer-ai-editor');

    const dataset = loadDataset(args.dir, args.layout, args.valCount);
    const devBubbles = dataset.devPages.reduce((s, p) => s + p.items.length, 0);
    const valBubbles = dataset.valPages.reduce((s, p) => s + p.items.length, 0);

    console.log('=== DATASET DE PRUEBAS OCR (EXTERNO AL REPO) ===');
    console.log(`Carpeta: ${args.dir}`);
    console.log(`Layouts: ${dataset.layoutFiles.map((f) => path.basename(f)).join(', ')}`);
    console.log(
      `DEV (ajuste): ${dataset.devPages.length} páginas (${devBubbles} globos) -> [${dataset.devPages.map((p) => p.fileName).join(', ')}]`,
    );
    console.log(
      `VAL (reservadas): ${dataset.valPages.length} páginas (${valBubbles} globos) -> [${dataset.valPages.map((p) => p.fileName).join(', ')}]`,
    );

    const win = new BrowserWindow({
      width: 64,
      height: 64,
      show: false,
      webPreferences: { offscreen: true },
    });
    await win.loadURL('about:blank');

    const targetPages = args.mode === 'validate' ? dataset.valPages : dataset.devPages;
    const cropCache = new Map();

    const baselineCfg = {
      name: `Baseline app actual (${args.lang.toUpperCase()} · maxSide=384, cropPad=8, linePad=0.60/0.45)`,
      maxSide: args.maxSide,
      maxUpscale: args.maxUpscale,
      minShortSide: args.minShortSide,
      cropPad: args.cropPad,
      linePadX: args.linePadX,
      linePadY: args.linePadY,
    };

    if (dataset.excludedItems.length > 0) {
      console.log(`Excluidos de la medición (${dataset.excludedItems.length}): ${dataset.excludedItems.map((e) => `${e.id} (${e.reason})`).join(', ')}`);
    }
    if (dataset.undetectedSfx.length > 0) {
      console.log(`SFX no detectados (contados aparte, ${dataset.undetectedSfx.length}): ${dataset.undetectedSfx.map((s) => `${s.pageFile}:${s.text}`).join(', ')}`);
    }

    if (args.mode === 'baseline') {
      const res = await evaluateConfig(userDataPath, win, targetPages, cropCache, args.lang, baselineCfg);
      console.log(`\n=== LÍNEA BASE RAPIDOCR ACTUAL (${args.lang.toUpperCase()} · SOLO DEV) ===`);
      console.log(`Globos exactos (normalizado): ${res.exactNorm}/${res.totalBubbles} (${(res.exactRate * 100).toFixed(1)}%)`);
      console.log(`Globos exactos en letras:     ${res.exactLetters}/${res.totalBubbles} (${((res.exactLetters / Math.max(1, res.totalBubbles)) * 100).toFixed(1)}%)`);
      console.log(`Globos exactos (estricto):    ${res.exactStrict}/${res.totalBubbles}`);
      console.log(`CER total (todo):             ${(res.cer * 100).toFixed(2)}% (${res.totalEditDist} ediciones / ${res.totalRefChars} chars)`);
      console.log(`CER letras (sin esp/punt):    ${(res.letterCer * 100).toFixed(2)}% (${res.totalLetterDist} ediciones / ${res.totalLetterRefChars} letras)`);
      console.log(`Errores de espacios:          ${res.totalSpaceDist} (sobre ${res.totalSpaceRef} espacios de referencia)`);
      console.log(`Errores de puntuación:        ${res.totalPunctDist} (sobre ${res.totalPunctRef} signos de referencia)`);
      if (args.lang === 'en') {
        console.log(`Confusiones específicas:      R↔K=${res.rkTotal} | I↔L/1=${res.ilTotal} | T↔1=${res.t1Total}`);
      }
      console.log(`Lecturas vacías:              ${res.emptyCount}`);
      console.log(`Tiempo total:                 ${Math.round(res.elapsedMs)} ms (${Math.round(res.msPerBubble)} ms/globo)`);

      console.log('\n| Globo | Rol | Conf | Letras | Esp. | Punt. | Esperado | Leído |');
      console.log('| :--- | :--- | :---: | :---: | :---: | :---: | :--- | :--- |');
      for (const r of res.rows) {
        console.log(
          `| ${r.id} | ${r.role} | ${r.confidence.toFixed(2)} | ${r.letterDist} | ${r.spaceDist} | ${r.punctDist} | ${r.expected.replace(/\|/g, '\\|')} | ${r.actual.replace(/\|/g, '\\|')} |`,
        );
      }
      printThresholdAnalysis(res.rows);
    } else if (args.mode === 'sweep') {
      const configs = [
        baselineCfg,
        { ...baselineCfg, name: 'maxSide=640', maxSide: 640 },
        { ...baselineCfg, name: 'maxSide=960', maxSide: 960 },
        { ...baselineCfg, name: 'upscale pequeños (minShort=160, 3x)', minShortSide: 160, maxUpscale: 3.0 },
        { ...baselineCfg, name: 'upscale pequeños (minShort=224, 3x)', minShortSide: 224, maxUpscale: 3.0 },
        { ...baselineCfg, name: 'cropPad=0px', cropPad: 0 },
        { ...baselineCfg, name: 'cropPad=8px', cropPad: 8 },
        { ...baselineCfg, name: 'cropPad=12px', cropPad: 12 },
        { ...baselineCfg, name: 'linePadX=0.25, Y=0.18', linePadX: 0.25, linePadY: 0.18 },
        { ...baselineCfg, name: 'linePadX=0.60, Y=0.35', linePadX: 0.60, linePadY: 0.35 },
      ];

      console.log('\n=== COMPARATIVA DE EXPERIMENTOS AISLADOS (SOLO DEV) ===');
      console.log('| Configuración | Exactos | CER (%) | R/K · I/L · T/1 | Vacíos | Tiempo (ms) | ms/globo |');
      console.log('| :--- | :---: | :---: | :---: | :---: | :---: | :---: |');

      for (const cfg of configs) {
        const res = await evaluateConfig(userDataPath, win, targetPages, cropCache, args.lang, cfg);
        console.log(
          `| ${res.name} | ${res.exactNorm}/${res.totalBubbles} (${(res.exactRate * 100).toFixed(1)}%) | ${(res.cer * 100).toFixed(2)}% | ${res.rkTotal} · ${res.ilTotal} · ${res.t1Total} | ${res.emptyCount} | ${Math.round(res.elapsedMs)} | ${Math.round(res.msPerBubble)} |`,
        );
      }
    } else if (args.mode === 'validate') {
      const customCfg = {
        name: `Validación (maxSide=${args.maxSide}, minShort=${args.minShortSide}, cropPad=${args.cropPad})`,
        maxSide: args.maxSide,
        maxUpscale: args.maxUpscale,
        minShortSide: args.minShortSide,
        cropPad: args.cropPad,
        linePadX: args.linePadX,
        linePadY: args.linePadY,
      };
      const baseVal = await evaluateConfig(userDataPath, win, targetPages, cropCache, args.lang, baselineCfg);
      const winVal = await evaluateConfig(userDataPath, win, targetPages, cropCache, args.lang, customCfg);
      console.log('\n=== VALIDACIÓN FINAL (PÁGINAS RESERVADAS VAL) ===');
      console.log(`Baseline: Exactos ${baseVal.exactNorm}/${baseVal.totalBubbles} (${(baseVal.exactRate * 100).toFixed(1)}%) | CER ${(baseVal.cer * 100).toFixed(2)}% | R/K:${baseVal.rkTotal} I/L:${baseVal.ilTotal} T/1:${baseVal.t1Total} | ${Math.round(baseVal.elapsedMs)} ms`);
      console.log(`Elegida:  Exactos ${winVal.exactNorm}/${winVal.totalBubbles} (${(winVal.exactRate * 100).toFixed(1)}%) | CER ${(winVal.cer * 100).toFixed(2)}% | R/K:${winVal.rkTotal} I/L:${winVal.ilTotal} T/1:${winVal.t1Total} | ${Math.round(winVal.elapsedMs)} ms`);
      printThresholdAnalysis(winVal.rows);
    }

    win.destroy();
    await nativeDetectorOcr.releaseDetectorOcrSessions();
    app.exit(0);
  } catch (err) {
    console.error('[BENCHMARK ERROR]', err instanceof Error ? err.message : String(err));
    app.exit(1);
  }
});
