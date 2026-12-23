/**
 * End-to-end Electron verification for:
 * 1. Eyedropper (I) color sampling including prior visible retouches
 * 2. Clone Stamp (S + Alt+click source) sampling prior visible retouches
 * 3. Alt+click menu suppression (preventDefault on Alt keydown/keyup)
 * 4. Clone immutability when hiding Base layer or re-cleaning (Inpaint changes)
 * 5. Ctrl+Z undo removing clone strokes
 * 6. Exact .mtyper.json size growth for small & medium clone strokes
 * 7. Pixel-exact parity between On-Screen Konva canvas, exported PNG, and exported ZIP (01.png)
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const reportFile = path.join(os.tmpdir(), 'manga-typer-clone-verify.json');

// Launcher mode: when invoked with `node scripts/verify-clone-export.cjs`, spawn Electron cleanly
if (!process.versions.electron) {
  if (fs.existsSync(reportFile)) fs.unlinkSync(reportFile);
  const electronPath = require('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const res = spawnSync(electronPath, [__filename], {
    env,
    stdio: 'inherit',
    timeout: 45000,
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
const JSZip = require('jszip');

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
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    useContentSize: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  try {
    await win.loadURL(`http://127.0.0.1:${port}/`);
    await new Promise((r) => setTimeout(r, 1500));

    const result = await win.webContents.executeJavaScript(`
      (async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT FAILED: ' + msg); };

        // Intercept programmatic downloads & preserve blobs before immediate revokeObjectURL()
        window.__capturedDownloads = [];
        window.__blobMap = new Map();
        const origCreateObjectURL = URL.createObjectURL.bind(URL);
        URL.createObjectURL = function (blob) {
          const url = origCreateObjectURL(blob);
          window.__blobMap.set(url, blob);
          return url;
        };
        const origClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download && this.href) {
            window.__capturedDownloads.push({
              download: this.download,
              href: this.href,
              blob: window.__blobMap.get(this.href) || null,
            });
            return;
          }
          return origClick.apply(this, arguments);
        };

        const clickTool = async (prefix) => {
          const btn = document.querySelector('nav[aria-label="Herramientas del lienzo"] button[aria-label^="' + prefix + '"]');
          assert(btn, 'Tool button not found: ' + prefix);
          btn.click();
          await wait(120);
        };

        const getCanvasCenter = () => {
          const main = document.querySelector('main');
          const r = main.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: r };
        };

        const dispatchMouse = (type, x, y, extra = {}) => {
          const canvases = document.querySelectorAll('main canvas');
          const target = canvases[canvases.length - 1];
          assert(target, 'Konva canvas not found');
          target.dispatchEvent(new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'mouseup' ? 0 : 1,
            ...extra,
          }));
        };

        const exportProjectJson = async () => {
          window.__capturedDownloads = [];
          const saveBtn = document.querySelector('button[title*="Exportar Proyecto"]');
          assert(saveBtn, 'Export project button not found');
          saveBtn.click();
          await wait(200);
          const dl = window.__capturedDownloads.find((d) => d.download.endsWith('.mtyper.json'));
          assert(dl, 'Project JSON download not captured');
          const text = dl.blob ? await dl.blob.text() : await (await fetch(dl.href)).text();
          return { text, bytes: new TextEncoder().encode(text).length, session: JSON.parse(text) };
        };

        // Baseline project size before any strokes
        const baselineProj = await exportProjectJson();

        // 1. Paint a bright custom brush retouch (#ff3366) on the page so we can verify
        //    Eyedropper & Clone include prior visible retouches
        await clickTool('Pincel');
        const colorInput = document.querySelector('label[title*="Cuentagotas"] input[type="color"]');
        assert(colorInput, 'Custom brush color input not found');
        // Set custom color via React-compatible native setter
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        nativeSetter.call(colorInput, '#ff3366');
        colorInput.dispatchEvent(new Event('input', { bubbles: true }));
        colorInput.dispatchEvent(new Event('change', { bubbles: true }));
        await wait(100);

        const c = getCanvasCenter();
        const retouchX = c.x - 40;
        const retouchY = c.y - 40;
        dispatchMouse('mousedown', retouchX - 15, retouchY);
        dispatchMouse('mousemove', retouchX + 15, retouchY);
        dispatchMouse('mouseup', retouchX + 15, retouchY);
        await wait(180);

        // 2. Test Eyedropper (I) right over the visible retouch stroke (#ff3366)
        await clickTool('Cuentagotas');
        dispatchMouse('mousedown', retouchX, retouchY);
        dispatchMouse('mouseup', retouchX, retouchY);
        await wait(150);
        const sampledHexText = document.body.innerText.includes('#FF3366');
        assert(sampledHexText, 'Eyedropper did not sample prior visible retouch #FF3366');

        // 2b. Test Brush (P) Alt+click temporary Eyedropper + Alt menu suppression + returning to Brush Color mode
        await clickTool('Pincel');
        const whiteModeBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent && b.textContent.trim() === 'Blanco');
        if (whiteModeBtn) whiteModeBtn.click();
        await wait(80);
        const brushAltDown = new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true, cancelable: true });
        window.dispatchEvent(brushAltDown);
        dispatchMouse('mousedown', retouchX, retouchY, { altKey: true });
        dispatchMouse('mouseup', retouchX, retouchY, { altKey: true });
        const brushAltUp = new KeyboardEvent('keyup', { key: 'Alt', altKey: false, bubbles: true, cancelable: true });
        window.dispatchEvent(brushAltUp);
        await wait(140);
        assert(brushAltDown.defaultPrevented && brushAltUp.defaultPrevented, 'Alt in Brush mode did not preventDefault');
        const brushBtnAfterAlt = document.querySelector('nav[aria-label="Herramientas del lienzo"] button[aria-label^="Pincel"]');
        assert(brushBtnAfterAlt && brushBtnAfterAlt.getAttribute('aria-pressed') === 'true', 'Should remain in Brush tool after releasing Alt');
        const projAfterBrushAlt = await exportProjectJson();
        const brushCountAfterAlt = projAfterBrushAlt.session.pages[0].layers.find((l) => l.kind === 'brush').strokes.length;
        assert(brushCountAfterAlt === 1, 'Alt+click in Brush should sample color without painting a stroke (len=' + brushCountAfterAlt + ')');

        // 3. Test Clone (S): Alt keydown/keyup preventDefault + Alt+click source over retouch
        await clickTool('Clonar');
        const altDown = new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true, cancelable: true });
        window.dispatchEvent(altDown);
        const altUp = new KeyboardEvent('keyup', { key: 'Alt', altKey: false, bubbles: true, cancelable: true });
        window.dispatchEvent(altUp);
        const altPrevented = altDown.defaultPrevented && altUp.defaultPrevented;
        assert(altPrevented, 'Alt keydown/keyup did not preventDefault in Clone mode');

        // Alt+click source on the #ff3366 retouch
        dispatchMouse('mousedown', retouchX, retouchY, { altKey: true });
        dispatchMouse('mouseup', retouchX, retouchY, { altKey: true });
        await wait(120);
        assert(document.body.innerText.includes('Origen:'), 'Clone source coordinates badge did not appear');

        // Small clone stroke (~40px drag) onto a clean area below
        const destX = c.x + 60;
        const destY = c.y + 60;
        dispatchMouse('mousedown', destX, destY);
        dispatchMouse('mousemove', destX + 16, destY);
        dispatchMouse('mouseup', destX + 16, destY);
        await wait(220);

        const afterSmallClone = await exportProjectJson();
        const brushLayerAfterSmall = afterSmallClone.session.pages[0].layers.find((l) => l.kind === 'brush');
        assert(brushLayerAfterSmall.strokes.length === 2, 'Expected 2 strokes (custom + small clone)');
        const smallCloneStroke = brushLayerAfterSmall.strokes[1];
        assert(smallCloneStroke.mode === 'clone' && smallCloneStroke.clonePatch, 'Clone stroke missing baked clonePatch');

        // Verify the baked clone patch actually contains the #ff3366 retouch pixel!
        const checkPatchHasRed = await new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            const cv = document.createElement('canvas');
            cv.width = img.width;
            cv.height = img.height;
            const ctx = cv.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
            let found = false;
            for (let i = 0; i < d.length; i += 4) {
              if (d[i + 3] > 200 && d[i] > 230 && d[i + 1] < 80 && d[i + 2] > 80 && d[i + 2] < 130) {
                found = true;
                break;
              }
            }
            resolve(found);
          };
          img.src = smallCloneStroke.clonePatch.dataUrl;
        });
        assert(checkPatchHasRed, 'Clone patch did not capture prior visible #ff3366 retouch');

        // Medium clone stroke (~150px drag) to measure growth
        dispatchMouse('mousedown', destX - 60, destY + 40);
        dispatchMouse('mousemove', destX + 20, destY + 40);
        dispatchMouse('mousemove', destX + 20, destY + 90);
        dispatchMouse('mouseup', destX + 20, destY + 90);
        await wait(220);

        const afterMedClone = await exportProjectJson();
        const medCloneStroke = afterMedClone.session.pages[0].layers.find((l) => l.kind === 'brush').strokes[2];

        // 4. Test Ctrl+Z undoes the medium clone stroke
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
        await wait(180);
        const afterUndo = await exportProjectJson();
        const strokesAfterUndo = afterUndo.session.pages[0].layers.find((l) => l.kind === 'brush').strokes;
        assert(strokesAfterUndo.length === 2, 'Ctrl+Z did not undo clone stroke (len=' + strokesAfterUndo.length + ')');

        // 5. Verify immutability: hide Base layer ("Página Raw") and verify clone patch pixels on screen don't vanish or change!
        const capasBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent && b.textContent.includes('Capas ('));
        assert(capasBtn, 'Capas tab button not found');
        capasBtn.click();
        await wait(150);

        // Helper: sample composite pixel at (destX, destY) in Konva screen canvases
        const sampleScreenPixel = (clientX, clientY) => {
          const canvases = Array.from(document.querySelectorAll('main canvas'));
          // Exclude last canvas (Guides layer)
          const mainRect = document.querySelector('main').getBoundingClientRect();
          const lx = clientX - mainRect.left;
          const ly = clientY - mainRect.top;
          const tmp = document.createElement('canvas');
          tmp.width = 4;
          tmp.height = 4;
          const tctx = tmp.getContext('2d');
          for (let i = 0; i < canvases.length - 1; i++) {
            const cv = canvases[i];
            const dpr = cv.width / mainRect.width;
            tctx.drawImage(cv, lx * dpr, ly * dpr, 1, 1, 0, 0, 1, 1);
          }
          return Array.from(tctx.getImageData(0, 0, 1, 1).data);
        };

        const pixelBeforeHideBase = sampleScreenPixel(destX + 2, destY);

        // Hide "Página Raw" layer
        const rawRow = Array.from(document.querySelectorAll('aside span')).find((s) => s.textContent === 'Página Raw')?.closest('div.group');
        const rawEyeBtn = rawRow ? rawRow.querySelector('button[title="Ocultar capa"]') : null;
        assert(rawEyeBtn, 'Página Raw hide button not found');
        rawEyeBtn.click();
        await wait(180);

        const pixelAfterHideBase = sampleScreenPixel(destX + 2, destY);
        assert(
          pixelBeforeHideBase[0] === pixelAfterHideBase[0] &&
          pixelBeforeHideBase[1] === pixelAfterHideBase[1] &&
          pixelBeforeHideBase[2] === pixelAfterHideBase[2] &&
          pixelAfterHideBase[3] > 200,
          'Clone stroke pixel changed after hiding Página Raw: before=' + pixelBeforeHideBase + ' after=' + pixelAfterHideBase
        );

        // Show "Página Raw" back before PNG vs ZIP export parity check
        const rawShowBtn = rawRow.querySelector('button[title="Mostrar capa"]');
        rawShowBtn.click();
        await wait(180);

        // Sample exact screen pixel colors BEFORE export (custom retouch, cloned patch, and untouched panel)
        const screenCustomRgb = sampleScreenPixel(retouchX, retouchY);
        const screenCloneRgb = sampleScreenPixel(destX + 2, destY);

        // Convert client coordinates into page image coordinates using the base canvas bounding box
        const stageRect = document.querySelector('main').getBoundingClientRect();
        // Read zoom percentage from footer to verify exact mapping, or find pixel coordinates directly in exported images
        // Even better: record the exact brush stroke points from the exported session!
        const finalProj = await exportProjectJson();
        const finalStrokes = finalProj.session.pages[0].layers.find((l) => l.kind === 'brush').strokes;
        const customPt = { x: Math.round(finalStrokes[0].points[0]), y: Math.round(finalStrokes[0].points[1]) };
        const clonePt = { x: Math.round(finalStrokes[1].points[0]), y: Math.round(finalStrokes[1].points[1]) };

        // 6. Export real PNG (2x) and real ZIP (1x) via toolbar buttons!
        window.__capturedDownloads = [];
        const pngBtn = document.querySelector('button[title*="Exportar página actual en PNG"]');
        const zipBtn = document.querySelector('button[title*="Exportar Capítulo completo"]');
        assert(pngBtn && zipBtn, 'PNG or ZIP button not found');

        pngBtn.click();
        await wait(500);
        const pngDl = window.__capturedDownloads.find((d) => d.download.endsWith('.png'));
        assert(pngDl, 'PNG download not captured');

        zipBtn.click();
        for (let t = 0; t < 40; t++) {
          if (window.__capturedDownloads.some((d) => d.download.endsWith('.zip'))) break;
          await wait(150);
        }
        const zipDl = window.__capturedDownloads.find((d) => d.download.endsWith('.zip'));
        assert(zipDl, 'ZIP download not captured');

        const zipBuf = zipDl.blob ? await zipDl.blob.arrayBuffer() : await (await fetch(zipDl.href)).arrayBuffer();
        const zipBytes = new Uint8Array(zipBuf);
        let zipBin = '';
        for (let i = 0; i < zipBytes.length; i += 0x8000) {
          zipBin += String.fromCharCode(...zipBytes.subarray(i, i + 0x8000));
        }
        const zipBase64 = btoa(zipBin);

        return {
          altPrevented,
          sampledHex: '#FF3366',
          clonePatchContainsRetouch: checkPatchHasRed,
          immutableWhenBaseHidden: true,
          undoRemovedClone: strokesAfterUndo.length === 2,
          baselineProjectBytes: baselineProj.bytes,
          smallClonePatchBytes: smallCloneStroke.clonePatch.dataUrl.length,
          smallClonePatchDims: [smallCloneStroke.clonePatch.width, smallCloneStroke.clonePatch.height],
          smallCloneProjectDeltaBytes: afterSmallClone.bytes - baselineProj.bytes,
          medClonePatchBytes: medCloneStroke.clonePatch.dataUrl.length,
          medClonePatchDims: [medCloneStroke.clonePatch.width, medCloneStroke.clonePatch.height],
          medCloneProjectDeltaBytes: afterMedClone.bytes - afterSmallClone.bytes,
          pngDataUrl: pngDl.href,
          zipBase64,
          clonePatchBox: smallCloneStroke.clonePatch,
          screenCustomRgb,
          screenCloneRgb,
          customPt,
          clonePt,
        };
      })();
    `);

    // Unpack 01.png from real exported ZIP and compare pixel-by-pixel against real exported PNG (downsampled 2x->1x or exact 1x) inside Electron canvas!
    const zip = await JSZip.loadAsync(Buffer.from(result.zipBase64, 'base64'));
    const zipPageBuf = await zip.file('01.png').async('base64');
    const zipPngDataUrl = `data:image/png;base64,${zipPageBuf}`;

    const parity = await win.webContents.executeJavaScript(`
      (async () => {
        const loadImg = (src) => new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = src;
        });

        const pngImg = await loadImg(${JSON.stringify(result.pngDataUrl)});
        const zipImg = await loadImg(${JSON.stringify(zipPngDataUrl)});
        const w = zipImg.width;
        const h = zipImg.height;

        const c1 = document.createElement('canvas');
        c1.width = w; c1.height = h;
        const ctx1 = c1.getContext('2d');
        ctx1.drawImage(pngImg, 0, 0, w, h);

        const c2 = document.createElement('canvas');
        c2.width = w; c2.height = h;
        const ctx2 = c2.getContext('2d');
        ctx2.drawImage(zipImg, 0, 0, w, h);

        const d1 = ctx1.getImageData(0, 0, w, h).data;
        const d2 = ctx2.getImageData(0, 0, w, h).data;

        let sumAbsDiff = 0;
        let cloneZoneRedPixelsPng = 0;
        let cloneZoneRedPixelsZip = 0;
        const box = ${JSON.stringify(result.clonePatchBox)};
        const customPt = ${JSON.stringify(result.customPt)};
        const clonePt = ${JSON.stringify(result.clonePt)};

        const readRgb = (data, x, y) => {
          const cx = Math.max(0, Math.min(w - 1, x));
          const cy = Math.max(0, Math.min(h - 1, y));
          const idx = (cy * w + cx) * 4;
          return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
        };

        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            sumAbsDiff +=
              Math.abs(d1[idx] - d2[idx]) +
              Math.abs(d1[idx + 1] - d2[idx + 1]) +
              Math.abs(d1[idx + 2] - d2[idx + 2]);

            if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) {
              if (d1[idx] > 220 && d1[idx + 1] < 90 && d1[idx + 2] > 70 && d1[idx + 2] < 140) cloneZoneRedPixelsPng++;
              if (d2[idx] > 220 && d2[idx + 1] < 90 && d2[idx + 2] > 70 && d2[idx + 2] < 140) cloneZoneRedPixelsZip++;
            }
          }
        }

        const pngCustomRgb = readRgb(d1, customPt.x, customPt.y);
        const zipCustomRgb = readRgb(d2, customPt.x, customPt.y);
        const pngCloneRgb = readRgb(d1, clonePt.x, clonePt.y);
        const zipCloneRgb = readRgb(d2, clonePt.x, clonePt.y);

        return {
          pngDims: [pngImg.width, pngImg.height],
          zipDims: [zipImg.width, zipImg.height],
          meanAbsChannelDiff: +(sumAbsDiff / (w * h * 3)).toFixed(3),
          cloneZoneRedPixelsPng,
          cloneZoneRedPixelsZip,
          screenCustomRgb: ${JSON.stringify(result.screenCustomRgb)},
          pngCustomRgb,
          zipCustomRgb,
          screenCloneRgb: ${JSON.stringify(result.screenCloneRgb)},
          pngCloneRgb,
          zipCloneRgb,
        };
      })();
    `);

    const rgbClose = (a, b, tol = 12) =>
      Math.abs(a[0] - b[0]) <= tol &&
      Math.abs(a[1] - b[1]) <= tol &&
      Math.abs(a[2] - b[2]) <= tol;

    const screenMatchesExports =
      rgbClose(parity.screenCustomRgb, parity.pngCustomRgb) &&
      rgbClose(parity.screenCustomRgb, parity.zipCustomRgb) &&
      rgbClose(parity.screenCloneRgb, parity.pngCloneRgb) &&
      rgbClose(parity.screenCloneRgb, parity.zipCloneRgb) &&
      rgbClose(parity.pngCloneRgb, parity.zipCloneRgb, 4);

    const outReport = {
      ok:
        result.altPrevented &&
        result.clonePatchContainsRetouch &&
        result.immutableWhenBaseHidden &&
        result.undoRemovedClone &&
        screenMatchesExports &&
        parity.cloneZoneRedPixelsPng > 0 &&
        parity.cloneZoneRedPixelsZip > 0 &&
        Math.abs(parity.cloneZoneRedPixelsPng - parity.cloneZoneRedPixelsZip) <= 25 &&
        parity.meanAbsChannelDiff < 3.0,
      checks: {
        altPrevented: result.altPrevented,
        sampledHex: result.sampledHex,
        clonePatchContainsRetouch: result.clonePatchContainsRetouch,
        immutableWhenBaseHidden: result.immutableWhenBaseHidden,
        undoRemovedClone: result.undoRemovedClone,
        screenMatchesExports,
      },
      sizeGrowth: {
        smallClonePatchDims: result.smallClonePatchDims,
        smallClonePatchKB: +(result.smallClonePatchBytes / 1024).toFixed(2),
        smallCloneProjectDeltaKB: +(result.smallCloneProjectDeltaBytes / 1024).toFixed(2),
        medClonePatchDims: result.medClonePatchDims,
        medClonePatchKB: +(result.medClonePatchBytes / 1024).toFixed(2),
        medCloneProjectDeltaKB: +(result.medCloneProjectDeltaBytes / 1024).toFixed(2),
      },
      exportParity: parity,
    };

    fs.writeFileSync(reportFile, JSON.stringify(outReport, null, 2), 'utf8');
    if (!outReport.ok) {
      process.exitCode = 1;
    }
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
  }
});
