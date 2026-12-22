# Manga Typer & AI Editor

Editor modular de manga, manhwa y webtoon asistido por IA construido en **TypeScript + React + Konva.js**.  
Mantiene el motor tipográfico (`src/core/`) **100 % desacoplado de React y del DOM** (validado con `tsconfig.core.json`), pensado para reutilizarse en extensiones de navegador o plugins de Photoshop (UXP).

> **Demo en producción (Cloudflare Pages):** https://manga-typer.pages.dev  
> **Documentación técnica completa para colaboradores:** consulta [PROJECT_HANDOFF.md](./PROJECT_HANDOFF.md).

---

## Funcionalidades Principales

- **Editor Multi-Página por Capítulo:** Subida por lote o Drag & Drop con ordenamiento natural, navegador `Página X / N` (`PageUp` / `PageDown`), persistencia automática en **IndexedDB**, exportación/importación de proyecto completo (`.mtyper.json`) y exportación del capítulo entero a **ZIP** en resolución original.
- **Pipeline IA Híbrido sin Python (Recomendado):**
  - **NVIDIA NIM** (`nvidia/nemotron-3.5-super-vl-120b-a12b` para Visión/OCR y `nvidia/riva-translate-4b-instruct-v2` para traducción de texto) + **Google Gemini (`gemini-2.5-flash`)** con **Auto-Fallback**, cola secuencial FIFO (`concurrencia = 1`), `enable_thinking: false`, timeouts adaptativos (`45 s` visión / `20 s` texto), reintento automático y prueba de velocidad integrada.
  - **Tesseract.js en Web Worker** (offline/gratis, ideal para inglés rápido ~0.4 s) con auto-inversión de texto blanco sobre oscuro.
  - **Cleaner IA Local en Navegador (ONNX Web Worker, sin Python):** Selector entre **MI-GAN (~29 MB, rápido por defecto)**, **LaMa ONNX (~208 MB, máxima calidad)** y **Canvas Rápido (0 MB)**. Corre en WebGPU / WASM con caché persistente del navegador y modo híbrido inteligente (globos blancos lisos en `< 1 ms` + IA por recortes `512×512` solo en fondos pintados, degradados, tramas *screentone* o SFX).
  - **Backend FastAPI opcional (`backend/`):** Para quienes prefieran `manga-ocr` + `LaMa` en local.
- **Sistema de Capas Dinámicas y Pincel Manual (`P`):** Capas personalizadas de Redraw/SFX, Z-order, opacidad, visibilidad, candado, pincel blanco/negro/trama screentone con `Ctrl+Z`, y pan rápido con `Space + arrastrar` o rueda central.
- **Typesetting Inteligente y Perfiles por Serie:** Ajuste automático por búsqueda binaria, rol **Texto Flotante / Sin Globo**, deslizador de **Escala de Fuente (`50% – 200%`)**, degradados lineales/radiales, carga de fuentes locales (`.ttf/.otf/.woff2`), glosario por serie y perfiles `.profile.json`.
- **Guiones y Modo Tester:** Exportación e importación de guiones en `.txt`, `.md` y `.csv` (UTF-8 BOM para Excel), selector rápido de idiomas en barra superior y compartición 1-clic mediante enlace `#tester=...` o archivo `.mtyper-key.json`.
- **Programa de Escritorio (Electron + PWA) y Monitor de Salud/Errores:** Ventana nativa de escritorio (`npm run desktop`) con proxy `/nvidia-api` integrado, generación de `.exe` portable en Windows (`npm run desktop:build`), manifiesto PWA instalable desde el navegador, `ErrorBoundary` anti-pantalla blanca y **Monitor de Salud / Capturador de Errores** en vivo con redacción automática de API Keys y exportación de reportes JSON.

---

## Instalación y Arranque Local (Colaboradores y Testers)

### Requisitos previos
- **Node.js 20+** y `npm`
- *(Opcional)* **Python 3.10+** únicamente si deseas ejecutar el backend local `backend/` con `manga-ocr` / `LaMa`.

### 1. Clonar e instalar dependencias

```bash
git clone https://github.com/LeandroReyes004/manga-typer.git
cd manga-typer
npm install
```

### 2. Iniciar en modo desarrollo o como Programa de Escritorio

```bash
npm run dev           # Servidor web local en http://localhost:5185
npm run desktop       # Compila dist/ y abre la ventana nativa de escritorio (Electron)
npm run desktop:build # Genera el ejecutable portable de Windows (.exe) en release/
```

Vite levantará el editor en `http://localhost:5185` (o el siguiente puerto libre) con el proxy CORS `/nvidia-api` ya configurado en `vite.config.ts`.

### 3. Comandos de verificación y build

```bash
npm test               # Ejecuta las pruebas unitarias (Vitest)
npm run typecheck:core # Verifica que src/core/ compila sin dependencias del DOM
npm run typecheck      # Verifica tipos de core + frontend
npm run build          # Genera el bundle de producción en dist/
```

---

## Configurar API Keys (Sin tocar código)

Las claves **nunca** se guardan en el repositorio. Tienes dos formas rápidas de configurarlas en el navegador:

1. **Desde el editor:** Haz clic en el botón **Pipeline IA** (ícono de engranaje), elige **Híbrido Sin Python**, selecciona **NVIDIA NIM**, **Google Gemini** o **Auto-Fallback** y pega tu API Key (`nvapi-...` y/o `AIzaSy...`). Se guarda únicamente en tu `localStorage`.
2. **Enlace o archivo de Tester:** Si un colaborador te envió un enlace `#tester=...` o un archivo `.mtyper-key.json`, ábrelo o arrástralo sobre la ventana del editor para auto-configurar proveedor, modelo e idiomas al instante.

---

## Despliegue en Cloudflare Pages (Proxy NVIDIA NIM Nativo)

El proyecto incluye la Cloudflare Pages Function [functions/nvidia-api/[[path]].ts](./functions/nvidia-api/[[path]].ts), que reenvía `/nvidia-api/*` hacia `https://integrate.api.nvidia.com/*` con CORS habilitado y preservando `Authorization: Bearer nvapi-...`.

```bash
npm run deploy:cf
```

Esto ejecuta `npm run build` y publica `dist/` + `functions/` en Cloudflare Pages mediante Wrangler.

---

## Backend Local Opcional (FastAPI: `manga-ocr` + `LaMa`)

Si deseas usar el modo **Servidor IA Local (Python)**:

```bash
cd backend
python -m venv .venv
# Windows (PowerShell):
.\.venv\Scripts\Activate.ps1
# Linux / macOS:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Edita backend/.env y añade GEMINI_API_KEY y/o NVIDIA_API_KEY
uvicorn main:app --reload --port 8000
```

Luego selecciona **Servidor IA Local (Python)** dentro del modal **Pipeline IA** en la aplicación web.
