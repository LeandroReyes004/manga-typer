const { spawn } = require('node:child_process');
const path = require('node:path');

const electronBinary = require('electron');
const scriptPath = path.resolve(__dirname, 'benchmark-ocr-en.cjs');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, [scriptPath, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code) => process.exit(code ?? 0));
