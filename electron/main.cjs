const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const nativeInpaint = require('./native-inpaint.cjs');
const nativeDetectorOcr = require('./native-detector-ocr.cjs');

const NVIDIA_UPSTREAM = 'https://integrate.api.nvidia.com';
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

let mainWindow = null;
let localServer = null;

function getLogsDir() {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function appendDiagnosticLog(entry) {
  try {
    const logFile = path.join(getLogsDir(), 'diagnostics.log');
    const line = `[${new Date().toISOString()}] [${entry.level || 'error'}] [${entry.source || 'desktop'}] ${entry.message || ''}${entry.stack ? `\n${entry.stack}` : ''}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // Ignore disk log errors
  }
}

function forwardErrorToWindow(level, message, stack) {
  appendDiagnosticLog({ level, source: 'electron', message, stack });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('manga-typer:main-error', { level, message, stack });
  }
}

async function handleNvidiaProxy(req, res) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  const subPath = (req.url || '').replace(/^\/nvidia-api/, '');
  const targetUrl = `${NVIDIA_UPSTREAM}${subPath}`;

  try {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const bodyBuf = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

    const headers = {};
    if (req.headers.authorization) headers.Authorization = req.headers.authorization;
    if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
    headers.Accept = req.headers.accept || 'application/json';

    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyBuf,
    });

    const outHeaders = { ...corsHeaders };
    const ct = upstream.headers.get('content-type');
    if (ct) outHeaders['Content-Type'] = ct;

    res.writeHead(upstream.status, outHeaders);
    const outBuf = Buffer.from(await upstream.arrayBuffer());
    res.end(outBuf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    forwardErrorToWindow('error', `Proxy desktop NVIDIA NIM falló: ${msg}`);
    res.writeHead(502, { 'Content-Type': 'application/json', ...corsHeaders });
    res.end(JSON.stringify({ error: { message: `Proxy desktop NVIDIA NIM: ${msg}` } }));
  }
}

function startDistServer() {
  const distDir = path.join(__dirname, '..', 'dist');

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = req.url || '/';

      if (reqUrl.startsWith('/nvidia-api/')) {
        void handleNvidiaProxy(req, res);
        return;
      }

      const cleanPath = decodeURIComponent(reqUrl.split('?')[0]);
      const normalized = path.normalize(cleanPath).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(distDir, normalized === '/' ? 'index.html' : normalized);

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Archivo no encontrado');
          return;
        }
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(data);
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('No se pudo asignar un puerto local para la app de escritorio.'));
        return;
      }
      localServer = server;
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function buildAppMenu() {
  const template = [
    {
      label: 'Archivo',
      submenu: [{ role: 'quit', label: 'Salir' }],
    },
    {
      label: 'Edición',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'forceReload', label: 'Recarga forzada' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Zoom 100%' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
      ],
    },
    {
      label: 'Diagnóstico',
      submenu: [
        {
          label: 'Abrir DevTools',
          accelerator: 'F12',
          click: () => mainWindow?.webContents.openDevTools({ mode: 'detach' }),
        },
        {
          label: 'Abrir carpeta de logs',
          click: () => void shell.openPath(getLogsDir()),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const devUrl = process.env.ELECTRON_DEV_URL;
  const startUrl = devUrl || (await startDistServer());

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'Manga Typer & AI Editor',
    backgroundColor: '#09090b',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    appendDiagnosticLog({
      level: 'error',
      source: 'electron',
      message: `Proceso de renderizado cerrado inesperadamente: ${details.reason} (code ${details.exitCode})`,
    });
  });

  await mainWindow.loadURL(startUrl);
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);

function getQuickFolders() {
  const candidates = [
    { label: 'Descargas', path: app.getPath('downloads') },
    { label: 'Imágenes', path: app.getPath('pictures') },
    { label: 'Escritorio', path: app.getPath('desktop') },
    { label: 'Documentos', path: app.getPath('documents') },
    { label: 'Usuario', path: app.getPath('home') },
  ];
  return candidates.filter((c) => {
    try {
      return fs.existsSync(c.path);
    } catch {
      return false;
    }
  });
}

ipcMain.handle('manga-typer:list-dir', async (_event, requestedDir) => {
  const quickFolders = getQuickFolders();
  const targetDir =
    requestedDir && typeof requestedDir === 'string' && fs.existsSync(requestedDir)
      ? requestedDir
      : app.getPath('downloads');

  const parentDir = path.dirname(targetDir);
  const canGoUp = parentDir !== targetDir;

  try {
    const dirents = await fs.promises.readdir(targetDir, { withFileTypes: true });
    const folders = [];
    const images = [];

    for (const d of dirents) {
      if (d.name.startsWith('.')) continue;
      const fullPath = path.join(targetDir, d.name);
      if (d.isDirectory()) {
        folders.push({ name: d.name, path: fullPath });
      } else if (d.isFile()) {
        const ext = path.extname(d.name).toLowerCase();
        if (IMAGE_EXTENSIONS.has(ext)) {
          let size = 0;
          let mtimeMs = 0;
          try {
            const st = await fs.promises.stat(fullPath);
            size = st.size;
            mtimeMs = st.mtimeMs;
          } catch {
            // Ignore stat failure on individual file
          }
          images.push({ name: d.name, path: fullPath, size, mtimeMs });
        }
      }
    }

    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    return {
      currentDir: targetDir,
      parentDir: canGoUp ? parentDir : null,
      quickFolders,
      folders,
      images,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      currentDir: targetDir,
      parentDir: canGoUp ? parentDir : null,
      quickFolders,
      folders: [],
      images: [],
      error: msg,
    };
  }
});

ipcMain.handle('manga-typer:read-files', async (_event, filePaths) => {
  if (!Array.isArray(filePaths) || filePaths.length === 0) return [];
  const files = [];
  for (const filePath of filePaths) {
    if (typeof filePath !== 'string') continue;
    try {
      const buf = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mimeType = MIME_TYPES[ext] || 'image/png';
      files.push({
        name: path.basename(filePath),
        mimeType,
        bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      forwardErrorToWindow('error', `No se pudo leer ${path.basename(filePath)}: ${msg}`);
    }
  }
  return files;
});

ipcMain.handle('manga-typer:pick-images', async () => {
  // Non-modal fallback dialog (do not pass mainWindow so the app UI never freezes)
  const res = await dialog.showOpenDialog({
    title: 'Seleccionar páginas de manga / webtoon',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Imágenes (PNG, JPG, WebP)', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  if (res.canceled || res.filePaths.length === 0) return [];

  const files = [];
  for (const filePath of res.filePaths) {
    try {
      const buf = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mimeType = MIME_TYPES[ext] || 'image/png';
      files.push({
        name: path.basename(filePath),
        mimeType,
        bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      forwardErrorToWindow('error', `No se pudo leer ${path.basename(filePath)}: ${msg}`);
    }
  }
  return files;
});

ipcMain.handle('manga-typer:inpaint-check-cache', () => {
  return nativeInpaint.checkCachedModels(app.getPath('userData'));
});

ipcMain.handle('manga-typer:inpaint-clear-cache', async () => {
  return nativeInpaint.clearCachedModels(app.getPath('userData'));
});

ipcMain.handle('manga-typer:inpaint-release', async () => {
  await nativeInpaint.releaseSession();
  await nativeDetectorOcr.releaseDetectorOcrSessions();
  return true;
});

ipcMain.handle('manga-typer:detect-check-cache', () => {
  return nativeDetectorOcr.checkCachedDetectorOcrModels(app.getPath('userData'));
});

ipcMain.handle('manga-typer:detect-regions', async (_event, payload) => {
  const emitProgress = (message, percent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('manga-typer:detect-progress', { message, percent });
    }
  };
  return nativeDetectorOcr.runNativeComicDetection(app.getPath('userData'), payload, emitProgress);
});

ipcMain.handle('manga-typer:rapid-ocr', async (_event, payload) => {
  const emitProgress = (message, percent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('manga-typer:detect-progress', { message, percent });
    }
  };
  return nativeDetectorOcr.runNativeRapidOcrBatch(app.getPath('userData'), payload, emitProgress);
});

ipcMain.handle('manga-typer:detect-text-lines', async (_event, payload) => {
  const emitProgress = (message, percent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('manga-typer:detect-progress', { message, percent });
    }
  };
  return nativeDetectorOcr.runNativeTextLineDetectBatch(
    app.getPath('userData'),
    payload,
    emitProgress,
  );
});

ipcMain.handle('manga-typer:inpaint-run', async (_event, payload) => {
  const { model, jobs } = payload || {};
  const emitProgress = (message, percent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('manga-typer:inpaint-progress', { message, percent });
    }
  };
  return nativeInpaint.runNativeInpaintBatch(
    app.getPath('userData'),
    model || 'lama-manga-int8',
    Array.isArray(jobs) ? jobs : [],
    emitProgress,
  );
});

ipcMain.on('manga-typer:open-devtools', () => {
  mainWindow?.webContents.openDevTools({ mode: 'detach' });
});

ipcMain.on('manga-typer:open-logs-folder', () => {
  void shell.openPath(getLogsDir());
});

ipcMain.on('manga-typer:log-error', (_event, payload) => {
  appendDiagnosticLog({
    level: payload?.level || 'error',
    source: payload?.source || 'renderer',
    message: payload?.message || 'Error en renderer',
    stack: payload?.stack,
  });
});

process.on('uncaughtException', (err) => {
  forwardErrorToWindow('error', `Main uncaughtException: ${err.message}`, err.stack);
});

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  const stack = reason instanceof Error ? reason.stack : undefined;
  forwardErrorToWindow('error', `Main unhandledRejection: ${msg}`, stack);
});

app.whenReady().then(async () => {
  buildAppMenu();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  void nativeInpaint.releaseSession();
  void nativeDetectorOcr.releaseDetectorOcrSessions();
  if (localServer) {
    localServer.close();
    localServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
