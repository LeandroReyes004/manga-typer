const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_SIGN_DIR = path.join(os.homedir(), '.manga-typer-codesign');
const DEFAULT_ENV_FILE = path.join(DEFAULT_SIGN_DIR, 'signing.env');

function loadEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function runStep(cmd, args, env) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

function main() {
  const fileEnv = loadEnvFile(DEFAULT_ENV_FILE);
  const cscLink = process.env.WIN_CSC_LINK || process.env.CSC_LINK || fileEnv.WIN_CSC_LINK;
  const cscPassword =
    process.env.WIN_CSC_KEY_PASSWORD ||
    process.env.CSC_KEY_PASSWORD ||
    fileEnv.WIN_CSC_KEY_PASSWORD;

  if (!cscLink || !fs.existsSync(cscLink)) {
    console.error(
      `[build-signed-win] ERROR: No se encontró el certificado .pfx de firma de código.\n` +
        `Esperado en WIN_CSC_LINK o en ${DEFAULT_ENV_FILE}.\n` +
        `No se generó ningún .exe sin firmar.`,
    );
    process.exit(1);
  }

  if (!cscPassword) {
    console.error(
      `[build-signed-win] ERROR: Falta WIN_CSC_KEY_PASSWORD en el entorno o en ${DEFAULT_ENV_FILE}.\n` +
        `No se generó ningún .exe sin firmar.`,
    );
    process.exit(1);
  }

  const buildEnv = {
    ...process.env,
    WIN_CSC_LINK: cscLink,
    WIN_CSC_KEY_PASSWORD: cscPassword,
  };

  console.log(`[build-signed-win] Certificado detectado: ${path.basename(cscLink)} (contraseña oculta)`);
  runStep('npm', ['run', 'prepare:models'], buildEnv);
  runStep('npm', ['run', 'build'], buildEnv);
  runStep('npx', ['electron-builder'], buildEnv);
}

main();
