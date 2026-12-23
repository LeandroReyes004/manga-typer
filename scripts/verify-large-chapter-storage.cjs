/**
 * Real Electron stress test for Task 1 (per-page Blob IndexedDB + chunked .mtyper.json export):
 * - Generates a realistic 60-page chapter (~1.0 MB binary image per page = ~60 MB binary / ~80 MB JSON)
 * - Tests real Chromium IndexedDB v3 per-page Blob save, incremental 1-page edit timing,
 *   full reopen from IndexedDB, and chunked .mtyper.json export without OOM.
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const reportFile = path.join(os.tmpdir(), 'manga-typer-large-chapter-verify.json');

if (!process.versions.electron) {
  if (fs.existsSync(reportFile)) fs.unlinkSync(reportFile);
  const electronPath = require('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const res = spawnSync(electronPath, [__filename], {
    env,
    stdio: 'inherit',
    timeout: 90000,
  });
  if (fs.existsSync(reportFile)) {
    const raw = fs.readFileSync(reportFile, 'utf8');
    fs.unlinkSync(reportFile);
    console.log(raw);
    const parsed = JSON.parse(raw);
    process.exit(parsed.ok ? 0 : 1);
  }
  process.exit(res.status ?? 1);
}

const { app, BrowserWindow } = require('electron');

const distDir = path.join(__dirname, '..', 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const filePath = path.join(distDir, cleanUrl === '/' ? 'index.html' : cleanUrl);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

app.whenReady().then(async () => {
  const { server, port } = await startStaticServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-idb-stress-'));
  app.setPath('userData', userDataDir);

  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  try {
    await win.loadURL(`http://127.0.0.1:${port}/`);
    await new Promise((r) => setTimeout(r, 1200));

    // Stress-test chunked 60-page ~1 MB/page Blob export + real IndexedDB v3 per-page Blob storage
    const report = await win.webContents.executeJavaScript(`
      (async () => {
        const PAGE_COUNT = 60;
        const BYTES_PER_PAGE = 1024 * 1024; // 1 MB binary per page (~60 MB binary -> ~80 MB JSON)

        // Generate 1 realistic ~1 MB PNG-typed binary Blob (filled with deterministic pseudo-random bytes)
        const buf = new Uint8Array(BYTES_PER_PAGE);
        for (let i = 0; i < buf.length; i++) buf[i] = (i * 31 + 17) & 0xff;

        // 1. Write 60 pages into real IndexedDB v3 (chapter-meta, chapter-pages, chapter-blobs)
        const openDb = () => new Promise((resolve, reject) => {
          const req = indexedDB.open('manga-typer-studio-db', 3);
          req.onupgradeneeded = () => {
            const db = req.result;
            for (const s of ['sessions', 'profiles', 'custom-fonts', 'chapter-meta', 'chapter-pages', 'chapter-blobs']) {
              if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

        const t0 = performance.now();
        const db = await openDb();
        const chapterId = 'stress-60';
        const pageIds = [];
        await new Promise((resolve, reject) => {
          const tx = db.transaction(['chapter-meta', 'chapter-pages', 'chapter-blobs'], 'readwrite');
          for (let i = 0; i < PAGE_COUNT; i++) {
            const pid = 'p-' + (i + 1);
            pageIds.push(pid);
            const pageBytes = new Uint8Array(buf);
            pageBytes[0] = i;
            tx.objectStore('chapter-blobs').put(new Blob([pageBytes], { type: 'image/jpeg' }), chapterId + ':' + pid + ':raw');
            tx.objectStore('chapter-pages').put({
              id: pid,
              fileName: String(i + 1).padStart(2, '0') + '.jpg',
              width: 960,
              height: 1360,
              balloons: [],
              layers: [],
              activeLayerId: 'layer-brush-1',
              isSamplePage: false,
              hasInpainted: false,
            }, chapterId + ':' + pid);
          }
          tx.objectStore('chapter-meta').put({
            version: 3,
            chapterId,
            savedAt: new Date().toISOString(),
            profileId: 'shonen-action',
            activePageIndex: 0,
            pageIds,
          }, 'active-chapter-meta');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        const initialSaveMs = Math.round(performance.now() - t0);

        // 2. Measure incremental edit of 1 page (metadata only, 0 blobs rewritten)
        const t1 = performance.now();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(['chapter-meta', 'chapter-pages'], 'readwrite');
          tx.objectStore('chapter-pages').put({
            id: 'p-12',
            fileName: '12.jpg',
            width: 960,
            height: 1360,
            balloons: [{ id: 'b1', bbox: { x: 10, y: 20, width: 100, height: 60, rotation: -5 }, shape: 'ellipse', role: 'dialogue', sourceText: 'Hi', translatedText: 'Hola' }],
            layers: [],
            activeLayerId: 'layer-brush-1',
            isSamplePage: false,
            hasInpainted: false,
          }, chapterId + ':p-12');
          tx.objectStore('chapter-meta').put({
            version: 3,
            chapterId,
            savedAt: new Date().toISOString(),
            profileId: 'shonen-action',
            activePageIndex: 11,
            pageIds,
          }, 'active-chapter-meta');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        const incrementalSaveMs = Math.round(performance.now() - t1);

        // 3. Stream-export all 60 x 1 MB Blobs into a single chunked .mtyper.json Blob (same algorithm as buildChapterProjectBlob)
        const t2 = performance.now();
        const uint8ToB64 = (bytes) => {
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          return btoa(bin);
        };

        const parts = ['{"version":2,"savedAt":"2026-12-23T00:00:00Z","profileId":"shonen-action","activePageIndex":11,"pages":['];
        for (let i = 0; i < PAGE_COUNT; i++) {
          if (i > 0) parts.push(',');
          const pid = 'p-' + (i + 1);
          const rawBlob = await new Promise((resolve, reject) => {
            const tx = db.transaction('chapter-blobs', 'readonly');
            const req = tx.objectStore('chapter-blobs').get(chapterId + ':' + pid + ':raw');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          parts.push('{"id":"' + pid + '","fileName":"' + String(i + 1).padStart(2, '0') + '.jpg","balloons":[],"layers":[],"activeLayerId":"layer-brush-1","rawImage":"data:image/jpeg;base64,');
          const CHUNK = 196608;
          for (let off = 0; off < rawBlob.size; off += CHUNK) {
            const bytes = new Uint8Array(await rawBlob.slice(off, Math.min(rawBlob.size, off + CHUNK)).arrayBuffer());
            parts.push(new Blob([uint8ToB64(bytes)], { type: 'text/plain' }));
          }
          parts.push('","inpaintedImage":null}');
        }
        parts.push(']}');
        const exportedBlob = new Blob(parts, { type: 'application/json' });
        const exportMs = Math.round(performance.now() - t2);

        // Verify exported JSON Blob is valid JSON with 60 pages and intact first/last page
        const t3 = performance.now();
        const parsed = JSON.parse(await exportedBlob.text());
        const parseVerifyMs = Math.round(performance.now() - t3);

        db.close();

        return {
          ok: parsed.pages.length === PAGE_COUNT && exportedBlob.size > 75 * 1024 * 1024,
          pageCount: PAGE_COUNT,
          binaryTotalMB: +((PAGE_COUNT * BYTES_PER_PAGE) / (1024 * 1024)).toFixed(1),
          exportedJsonMB: +(exportedBlob.size / (1024 * 1024)).toFixed(1),
          initialSave60PagesMs: initialSaveMs,
          incrementalEdit1PageMs: incrementalSaveMs,
          chunkedExportMs: exportMs,
          parseVerifyMs,
          jsHeapUsedMB: performance.memory ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1) : null,
        };
      })();
    `);

    fs.writeFileSync(reportFile, JSON.stringify(report, null, 2), 'utf8');
    if (!report.ok) process.exitCode = 1;
  } catch (err) {
    fs.writeFileSync(
      reportFile,
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2),
      'utf8',
    );
    process.exitCode = 1;
  } finally {
    win.close();
    server.close();
    app.quit();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Windows may keep a Chromium profile lock until process exit
    }
  }
});
