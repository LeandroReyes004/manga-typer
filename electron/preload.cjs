const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mangaTyperDesktop', {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  openDevTools: () => ipcRenderer.send('manga-typer:open-devtools'),
  openLogsFolder: () => ipcRenderer.send('manga-typer:open-logs-folder'),
  listDir: (dirPath) => ipcRenderer.invoke('manga-typer:list-dir', dirPath),
  readFiles: (filePaths) => ipcRenderer.invoke('manga-typer:read-files', filePaths),
  pickImages: () => ipcRenderer.invoke('manga-typer:pick-images'),
  runNativeInpaint: (payload) => ipcRenderer.invoke('manga-typer:inpaint-run', payload),
  checkNativeModels: () => ipcRenderer.invoke('manga-typer:inpaint-check-cache'),
  clearNativeModels: () => ipcRenderer.invoke('manga-typer:inpaint-clear-cache'),
  releaseNativeSession: () => ipcRenderer.invoke('manga-typer:inpaint-release'),
  onNativeInpaintProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('manga-typer:inpaint-progress', handler);
    return () => ipcRenderer.removeListener('manga-typer:inpaint-progress', handler);
  },
  checkNativeDetectorOcr: () => ipcRenderer.invoke('manga-typer:detect-check-cache'),
  runNativeComicDetect: (payload) => ipcRenderer.invoke('manga-typer:detect-regions', payload),
  runNativeRapidOcr: (payload) => ipcRenderer.invoke('manga-typer:rapid-ocr', payload),
  runNativeTextLineDetect: (payload) => ipcRenderer.invoke('manga-typer:detect-text-lines', payload),
  onNativeDetectProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('manga-typer:detect-progress', handler);
    return () => ipcRenderer.removeListener('manga-typer:detect-progress', handler);
  },
  logError: (payload) => ipcRenderer.send('manga-typer:log-error', payload),
  onMainError: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('manga-typer:main-error', handler);
    return () => ipcRenderer.removeListener('manga-typer:main-error', handler);
  },
});
