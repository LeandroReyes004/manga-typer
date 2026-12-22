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
    cropPad: 4,
    linePadX: 0.45,
    linePadY: 0.25,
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
  }
  return args;
}

function normalizeText(s) {
  return String(s || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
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

  for (const lf of layoutFiles) {
    const raw = JSON.parse(fs.readFileSync(lf, 'utf8'));
    if (!raw || raw.kind !== 'manga-typer-script-layout' || !Array.isArray(raw.pages)) {
      continue;
    }
    for (const p of raw.pages) {
      const fileName = String(p.fileName || '').trim();
      const stem = path.parse(fileName).name.toLowerCase();
      const imagePath = imageMap.get(fileName.toLowerCase()) || imageMap.get(stem);
      if (!imagePath) {
        console.warn(`[AVISO] Imagen no encontrada para página "${fileName}" en ${dirPath} — omitida.`);
        continue;
      }
      const items = (Array.isArray(p.items) ? p.items : [])
        .filter((it) => it && it.bbox && String(it.sourceText || '').trim().length > 0)
        .map((it, idx) => ({
          id: `${fileName}#${it.bubbleNumber ?? idx + 1}`,
          pageFile: fileName,
          bubbleNumber: it.bubbleNumber ?? idx + 1,
          role: it.role || 'dialogue',
          bbox: it.bbox,
          expectedText: String(it.sourceText || '').trim(),
          layoutImageWidth: Number(p.imageWidth) || 0,
          layoutImageHeight: Number(p.imageHeight) || 0,
        }));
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

  return { layoutFiles, allPages, devPages, valPages };
}

async function decodePageRgba(win, imagePath) {
  const buf = fs.readFileSync(imagePath);
  const ext = path.extname(imagePath).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.bmp'
          ? 'image/bmp'
          : 'image/jpeg';
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
  const res = await win.webContents.executeJavaScript(`
    (async () => {
      const img = new Image();
      img.src = ${JSON.stringify(dataUrl)};
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Error decodificando imagen'));
      });
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      return { width: w, height: h, rgba: Array.from(rgba) };
    })();
  `);
  return { width: res.width, height: res.height, rgba: Uint8Array.from(res.rgba) };
}

function cropFromPageRgba(pageImg, item, cropPad) {
  const { width: imgW, height: imgH, rgba } = pageImg;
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

  const out = new Uint8Array(sw * sh * 4);
  for (let row = 0; row < sh; row += 1) {
    const srcOff = ((sy + row) * imgW + sx) * 4;
    out.set(rgba.subarray(srcOff, srcOff + sw * 4), row * sw * 4);
  }
  return { id: item.id, width: sw, height: sh, rgba: out };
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

async function evaluateConfig(userDataPath, decodedPages, lang, cfg) {
  const crops = [];
  const itemMeta = new Map();

  for (const page of decodedPages) {
    for (const item of page.items) {
      crops.push(cropFromPageRgba(page.decoded, item, cfg.cropPad));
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
  let totalEditDist = 0;
  let totalRefChars = 0;
  let emptyCount = 0;
  const rows = [];

  for (const res of ocrResults) {
    const meta = itemMeta.get(res.id);
    if (!meta) continue;
    const expectedNorm = normalizeText(meta.expectedText);
    const actualNorm = normalizeText(res.text);
    const dist = levenshtein(expectedNorm, actualNorm);
    const refLen = Math.max(1, expectedNorm.length);
    const cer = dist / refLen;

    if (expectedNorm === actualNorm) exactNorm += 1;
    if (meta.expectedText.trim() === String(res.text || '').trim()) exactStrict += 1;
    if (!actualNorm) emptyCount += 1;

    totalEditDist += dist;
    totalRefChars += refLen;

    rows.push({
      id: res.id,
      role: meta.role,
      expected: meta.expectedText,
      actual: res.text || '',
      confidence: Number(res.confidence || 0),
      dist,
      cer,
      exact: expectedNorm === actualNorm,
      anomaly: hasEnglishTextAnomaly(res.text || ''),
    });
  }

  const totalBubbles = rows.length;
  const overallCer = totalRefChars > 0 ? totalEditDist / totalRefChars : 0;

  return {
    name: cfg.name,
    cfg,
    totalBubbles,
    exactNorm,
    exactStrict,
    exactRate: totalBubbles > 0 ? exactNorm / totalBubbles : 0,
    cer: overallCer,
    totalEditDist,
    totalRefChars,
    emptyCount,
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
    const decodedPages = [];
    for (const p of targetPages) {
      const decoded = await decodePageRgba(win, p.imagePath);
      decodedPages.push({ ...p, decoded });
    }
    win.destroy();

    const baselineCfg = {
      name: 'Baseline actual (384, pad=4)',
      maxSide: 384,
      maxUpscale: 2.0,
      minShortSide: 0,
      cropPad: 4,
      linePadX: 0.45,
      linePadY: 0.25,
    };

    if (args.mode === 'baseline') {
      const res = await evaluateConfig(userDataPath, decodedPages, args.lang, baselineCfg);
      console.log('\n=== LÍNEA BASE RAPIDOCR ACTUAL (DEV) ===');
      console.log(`Globos exactos (normalizado): ${res.exactNorm}/${res.totalBubbles} (${(res.exactRate * 100).toFixed(1)}%)`);
      console.log(`Globos exactos (estricto):    ${res.exactStrict}/${res.totalBubbles}`);
      console.log(`Error por carácter (CER):     ${(res.cer * 100).toFixed(2)}% (${res.totalEditDist} ediciones / ${res.totalRefChars} chars)`);
      console.log(`Lecturas vacías:              ${res.emptyCount}`);
      console.log(`Tiempo total:                 ${Math.round(res.elapsedMs)} ms (${Math.round(res.msPerBubble)} ms/globo)`);

      const worst = [...res.rows].filter((r) => !r.exact).sort((a, b) => b.cer - a.cer).slice(0, 12);
      if (worst.length > 0) {
        console.log('\n=== PEORES LECTURAS EN LÍNEA BASE ===');
        for (const w of worst) {
          console.log(
            `- ${w.id} [${w.role}] conf=${w.confidence.toFixed(2)} CER=${(w.cer * 100).toFixed(0)}%`,
          );
          console.log(`    Esperado: "${w.expected}"`);
          console.log(`    Leído:    "${w.actual}"`);
        }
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
      console.log('| Configuración | Exactos | CER (%) | Vacíos | Tiempo (ms) | ms/globo |');
      console.log('| :--- | :---: | :---: | :---: | :---: | :---: |');

      for (const cfg of configs) {
        const res = await evaluateConfig(userDataPath, decodedPages, args.lang, cfg);
        console.log(
          `| ${res.name} | ${res.exactNorm}/${res.totalBubbles} (${(res.exactRate * 100).toFixed(1)}%) | ${(res.cer * 100).toFixed(2)}% | ${res.emptyCount} | ${Math.round(res.elapsedMs)} | ${Math.round(res.msPerBubble)} |`,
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
      const baseVal = await evaluateConfig(userDataPath, decodedPages, args.lang, baselineCfg);
      const winVal = await evaluateConfig(userDataPath, decodedPages, args.lang, customCfg);
      console.log('\n=== VALIDACIÓN FINAL (PÁGINAS RESERVADAS VAL) ===');
      console.log(`Baseline: Exactos ${baseVal.exactNorm}/${baseVal.totalBubbles} (${(baseVal.exactRate * 100).toFixed(1)}%) | CER ${(baseVal.cer * 100).toFixed(2)}% | ${Math.round(baseVal.elapsedMs)} ms`);
      console.log(`Elegida:  Exactos ${winVal.exactNorm}/${winVal.totalBubbles} (${(winVal.exactRate * 100).toFixed(1)}%) | CER ${(winVal.cer * 100).toFixed(2)}% | ${Math.round(winVal.elapsedMs)} ms`);
      printThresholdAnalysis(winVal.rows);
    }

    await nativeDetectorOcr.releaseDetectorOcrSessions();
    app.exit(0);
  } catch (err) {
    console.error('[BENCHMARK ERROR]', err instanceof Error ? err.message : String(err));
    app.exit(1);
  }
});
