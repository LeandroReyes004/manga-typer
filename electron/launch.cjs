const { spawn } = require('node:child_process');
const electronPath = require('electron');

// Ensure Electron launches as a real desktop app even if invoked from an IDE with ELECTRON_RUN_AS_NODE=1
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
