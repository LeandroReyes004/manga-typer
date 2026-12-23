const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  OCR_DET_SPECS,
  isValidModelFile,
  downloadFileIfMissing,
} = require('../electron/native-detector-ocr.cjs');

const BUNDLED_DIR = path.join(__dirname, '..', 'electron', 'bundled-models');

function getAppDataModelCandidates(fileName) {
  const appData =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));
  const modelsDir = path.join(appData, 'manga-typer-ai-editor', 'models');
  return [
    path.join(modelsDir, fileName),
    path.join(modelsDir, 'ppocr-v5-mobile-det-bench.onnx'),
  ];
}

async function ensureBundledModels() {
  fs.mkdirSync(BUNDLED_DIR, { recursive: true });
  const spec = OCR_DET_SPECS.v5_ko;
  const targetPath = path.join(BUNDLED_DIR, spec.fileName);

  if (isValidModelFile(targetPath, spec)) {
    console.log(`[prepare:models] OK (ya verificado por SHA-256): ${targetPath}`);
    return targetPath;
  }

  for (const cached of getAppDataModelCandidates(spec.fileName)) {
    if (isValidModelFile(cached, spec)) {
      const partPath = `${targetPath}.part`;
      try {
        fs.copyFileSync(cached, partPath);
        if (!isValidModelFile(partPath, spec)) {
          throw new Error('Copia local corrupta');
        }
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
        fs.renameSync(partPath, targetPath);
        console.log(`[prepare:models] Copiado desde caché verificada (SHA-256 OK): ${targetPath}`);
        return targetPath;
      } catch {
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {
          // Ignore cleanup failure
        }
      }
    }
  }

  await downloadFileIfMissing(
    spec.url,
    targetPath,
    spec.label,
    (msg) => console.log(`[prepare:models] ${msg}`),
    50,
    spec,
  );
  console.log(`[prepare:models] Descargado y verificado (SHA-256 OK): ${targetPath}`);
  return targetPath;
}

ensureBundledModels().catch((err) => {
  console.error(`[prepare:models] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
