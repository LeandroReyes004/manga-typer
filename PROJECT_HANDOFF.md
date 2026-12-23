# Manga Typer & AI Editor — Documentación Técnica y Handoff

> **Rama activa de desarrollo:** `feat/ui-photoshop-layout` (mantener `main` estable hasta cerrar las tareas pendientes).  
> **Repositorio GitHub (privado):** `https://github.com/LeandroReyes004/manga-typer.git`  
> **Producción Web (Cloudflare Pages):** `https://manga-typer.pages.dev`  
> **Tests actuales:** `21` archivos / `91` pruebas (`npm test`) · `npm run typecheck:core` · `npm run build`

---

## 0. Guía Rápida para Continuar en Otra PC (Estado Actual y Conexiones)

### Cómo bajar y arrancar el proyecto en casa
```bash
git clone https://github.com/LeandroReyes004/manga-typer.git
cd manga-typer
git fetch origin
git checkout feat/ui-photoshop-layout
git pull origin feat/ui-photoshop-layout

npm install
npm run prepare:models   # Descarga y verifica por SHA-256 el modelo coreano empaquetado (4.6 MB)
npm test                 # Debe pasar: 21 archivos, 91 tests
npm run desktop          # Compila y abre la app de escritorio Electron
```

### Conexiones y servicios externos que usa el proyecto
| Conexión / Servicio | Para qué se usa | Cómo se autentica / dónde vive la clave |
| --- | --- | --- |
| **Google Gemini (`gemini-3.5-flash-lite`)** | Traducción en lote por página y Vision Recortes (`src/services/gemini-text-translator.ts`) | API Key del usuario en **Ajustes (`⚙`) → `localStorage`** (nunca en Git ni en `#tester` / `.mtyper-key.json`) |
| **NVIDIA NIM (`/nvidia-api/*`)** | **Solo pruebas** (proxy en `vite.config.ts`, `electron/main.cjs` y `functions/nvidia-api/[[path]].ts`) | API Key en **Ajustes (`⚙`) → `localStorage`** (no usar para trabajo real) |
| **HuggingFace (descarga automática ONNX)** | Modelos locales nativos en `electron/native-detector-ocr.cjs` y `electron/native-inpaint.cjs` (`comic-detector`, `ppocr-v4-det`, `ppocr-v5-mobile-det` verificado por SHA-256, `ppocr-en/ko/ja-rec`, `lama-manga-fp16`). Ver licencias en `THIRD_PARTY_LICENSES.md` | Público sin clave; se cachean en `%APPDATA%\manga-typer-ai-editor\models\` (y `ppocr-v5-mobile-det.onnx` se empaqueta en el `.exe` vía `npm run prepare:models`) |
| **DigiCert RFC 3161 (`http://timestamp.digicert.com`)** | Sello de tiempo SHA-256 al firmar el `.exe` con `npm run desktop:build:signed` | Público sin clave (solo usado al generar `.exe` firmado) |
| **GitHub (`LeandroReyes004/manga-typer`)** | Código fuente y ramas (`main` y `feat/ui-photoshop-layout`) | Credenciales de Git / GitHub de tu cuenta |
| **Cloudflare Pages (`manga-typer.pages.dev`)** | Despliegue web opcional (`npm run deploy:cf`) | Sesión de `wrangler` en tu PC (opcional; la app principal es escritorio Electron) |

### Archivos privados que NO están en Git (copiar aparte si los necesitas en casa)
1. **Certificado de firma interna de Windows:** carpeta `C:\Users\leandro.reyes\.manga-typer-codesign\` (`manga-typer-internal.pfx`, `signing.env` y `manga-typer-internal-public.cer`). Si quieres generar `.exe` firmados en tu casa, cópiala en `%USERPROFILE%\.manga-typer-codesign\` y revisa que `WIN_CSC_LINK` dentro de `signing.env` apunte a la ruta de tu usuario en casa. Para tu equipo se comparte **solo** `manga-typer-internal-public.cer` + `GUIA_CERTIFICADO_EQUIPO.html`.
2. **Tu clave API de Gemini:** se introduce directamente en `⚙ Ajustes` dentro de la app.
3. **Páginas de prueba OCR:** `C:\pst\ocr-pruebas\` (inglés y `coreano\val`). Nunca se suben al repo.
4. **Auditoría interna:** `AUDITORIA_TECNICA_COMPLETA.md` (excluida por `.gitignore`).

### Qué está terminado en `feat/ui-photoshop-layout` y qué sigue
- **Terminado:**
  - Migración a `gemini-3.5-flash-lite` y eliminación de claves en `#tester` / `.mtyper-key.json`.
  - Guardado seguro por página con Blobs en IndexedDB y migración segura.
  - Lectura y limpieza de capítulo completo con progreso, cancelar, reanudar y aviso previo a ZIP.
  - Exportación/importación para IA externa sin API key (`[MT-XXXXXX]`).
  - Interfaz estilo Photoshop: barra superior ordenada en 1 fila con menús Portal, herramientas a la izquierda (incl. Cuentagotas `I` y Clonar `S`), dock derecho unificado/plegable, `Ajustar al ancho` y barra inferior.
  - Deshacer/Rehacer unificado (`Ctrl+Z` / `Ctrl+Y`) con tope de memoria y aislamiento por capítulo.
  - **Tarea 3 (OCR Coreano):** `PP-OCRv5_mobile_det` oficial (Apache-2.0, SHA-256 verificado, empaquetado para `.exe`) + `cropPad=4` solo para `ko` (umbral dudoso `0.78`; `en`/`ja` sin cambios).
  - **Firma interna del `.exe`:** certificado autofirmado `Manga Typer Internal` (5 años), `npm run desktop:build:signed`, `GUIA_CERTIFICADO_EQUIPO.md` y `GUIA_CERTIFICADO_EQUIPO.html`.
- **Siguiente pendiente:**
  - **Tarea 4 — OCR japonés con `manga-ocr` ONNX** (`mayocream/manga-ocr-onnx`, Apache-2.0, texto vertical, descarga opcional, sin Python en el `.exe`), midiendo línea base y comparando antes de integrar.

---

Este documento resume la arquitectura, decisiones técnicas, módulos implementados y reglas invariantes del proyecto **Manga Typer & AI Editor** para que cualquier desarrollador o colaborador pueda continuar el desarrollo sin perder contexto.

---

## 1. Arquitectura Modular y Regla Invariante de `src/core/`

El proyecto sigue una separación estricta en tres capas para que el núcleo tipográfico sea **100 % portable** (reutilizable en extensiones de navegador, Node.js o plugins de Adobe Photoshop UXP):

1. **`src/core/` (Núcleo Puro — CERO DOM / CERO React):**
   - Validado de forma aislada con `tsconfig.core.json` (`"lib": ["ES2022"]`, `"types": []`) mediante `npm run typecheck:core`.
   - **Nunca** debe importar `window`, `document`, `HTMLCanvasElement`, `React`, `Konva` ni APIs del navegador.
   - Contiene:
     - `src/core/types/project-profile.ts`: Tipos de `ProjectProfile`, `RoleStyleRule`, `BubbleRole` (`dialogue`, `shout`, `whisper`, `thought`, `narration`, `sfx`, `floating`), `TextGradientFill` (`linear` 0°–360° y `radial` de 2–3 paradas), `BrushStroke`, `BalloonNode` y validador de perfiles JSON.
     - `src/core/types/layers.ts`: Modelo de capas dinámicas (`CanvasLayer`, Z-order, visibilidad, opacidad, bloqueo, creación/eliminación/reordenado).
     - `src/core/engine/line-breaker.ts`: Algoritmo de saltos de línea óptimos (evita palabras huérfanas y genera siluetas tipo diamante para globos).
     - `src/core/engine/auto-fit.ts`: Búsqueda binaria para ajustar texto al área útil de globos elípticos, rectangulares, nubes y picos (cuerdas geométricas + escala manual `fontScale`).
     - `src/core/drivers/render-driver.ts`: Contrato abstracto `IRenderDriver` e `ITextMeasurer` para desacoplar Konva de la lógica tipográfica.

2. **`src/services/` (Adaptadores del Navegador, Almacenamiento e IA):**
   - `konva-render-driver.ts`: Implementación de `IRenderDriver` sobre **Konva.js** (render de imagen Raw, Inpainting, capas raster/pincel con trama screentone, degradados en texto, guías interactivas, pan con `Space`/rueda central, dibujo continuo de globos con filtro anti-clic `< 24x18px` y exportación a resolución nativa).
   - `canvas-measurer.ts`: Medidor real de texto en `Canvas2D` implementando `ITextMeasurer`.
   - `font-resolver.ts`: Estrategia híbrida de fuentes (**Local Font Access API → Fuentes cargadas por el usuario `.ttf/.otf/.woff2` → Sistema → CDN/Google Fonts**).
   - `canvas-inpainter.ts`: Clasificador y limpieza rápida sin Python:
     - Detecta si existe un globo cerrado de color sólido (muestreo del anillo interior 8–12%) vs. trama/screentone (*patch-cloning*) vs. **texto flotante sobre fondo pintado/oscuro**.
     - En fondos ilustrados o sin globo blanco cerrado, **nunca rellena de blanco**: aplica difusión bilineal desde los 4 bordes (**Coons patch**) + suavizado elíptico para preservar el arte original.
   - `local-inpaint-worker.ts` y `local-inpaint-service.ts`: **Cleaner IA Local 100 % en navegador (`onnxruntime-web` en Web Worker)**:
     - Selector entre **MI-GAN Local** (`migan_pipeline_v2.onnx`, ~29.5 MB, ultra rápido por defecto), **LaMa ONNX** (`Carve/LaMa-ONNX/lama_fp32.onnx`, ~208 MB, máxima calidad en arte complejo y screentones) y **Canvas Rápido** (0 MB).
     - **Modo Híbrido Inteligente:** Limpia globos blancos lisos en `< 1 ms` con Canvas2D y envía únicamente recortes `512×512` con contexto de fondos complejos/pintados/tramas/SFX al modelo ONNX, recomponiendo solo el área enmascarada con borde suavizado (*feathering*) para no degradar el resto de la página.
     - Ejecuta en **WebGPU** cuando está disponible y cae automáticamente a **WASM SIMD** (`numThreads = 1`, sin requerir COOP/COEP, cargando los binarios WASM desde jsDelivr CDN para mantener `dist/` ligero en Cloudflare Pages).
     - Persiste los pesos descargados en **Cache Storage (`manga-typer-onnx-inpaint-v1`)** con progreso de descarga en vivo, auto-terminación del worker tras inactividad y fallback automático a Canvas si no hay red.
   - `local-ocr-worker.ts` y `local-ocr-service.ts`: Web Worker perezoso con `tesseract.js` (`jpn_vert`, `kor`, `eng`), `OffscreenCanvas`, escalado 2x en globos pequeños, **auto-inversión de texto claro sobre fondo oscuro**, binarización nítida y `tessedit_pageseg_mode: 6`. Libera RAM terminando el worker cuando no se usa.
   - `nvidia-nim-client.ts`: Cliente unificado para **NVIDIA NIM API** (`/nvidia-api/v1/chat/completions`).
   - `gemini-text-translator.ts`: Cliente directo para **Google Gemini (`gemini-3.5-flash-lite`)** en modo solo texto (enviando todos los globos de la página en una sola petición con corrección contextual de OCR) y modo Vision Recortes.
   - `ai-pipeline.ts`: Orquestador de los 3 modos de ejecución (`browser-hybrid`, `backend-server`, `local-demo`), cola secuencial FIFO y memoria de fallback.
   - `project-session-storage.ts`: Persistencia automática de capítulos multi-página en **IndexedDB** + exportación/importación `.mtyper.json`.
   - `chapter-exporter.ts`: Renderizado en resolución original y empaquetado de capítulos completos en `.zip` (`jszip`).
   - `profile-storage.ts`: Gestión y persistencia de perfiles tipográficos personalizados y fuentes locales.
   - `script-exporter.ts`: Exportación e importación de guiones en `.txt`, `.md` y `.csv` (UTF-8 BOM) para revisión y corrección externa.
   - `tester-share.ts`: Codificación/decodificación de enlaces `#tester=...` y archivos `.mtyper-key.json`.

3. **`src/components/` (Interfaz React + Tailwind CSS v4):**
   - `EditorToolbar.tsx`: Herramientas (`Seleccionar`, `Nuevo Globo (N)` con toggle `Auto-OCR al dibujar`, `Pincel (P)`, `Mover`), selector rápido de idiomas `Origen → Destino`, selector y gestor de perfiles, subida múltiple/lote, exportación de proyecto/ZIP/guion y botón `Compartir / Tester`.
   - `MangaCanvas.tsx`: Lienzo Konva interactivo con `Space + arrastrar` / botón central para pan rápido en webtoons largos y redimensionado en vivo.
   - `PageNavigatorBar.tsx`: Navegador de capítulos multi-página (`Página X / N`, miniaturas, `PageUp` / `PageDown`).
   - `LayersPanel.tsx`: Panel de capas dinámicas estilo editor gráfico.
   - `InspectorPanel.tsx`: Edición de texto original/traducido, rol tipográfico (incluyendo **Texto Flotante / Sin Globo**), deslizador de **Escala de Fuente (`50% – 200%`)**, degradados lineales/radiales con presets (*Fuego*, *Hielo*, *Metálico*) y configuración rápida.
   - `ProfileManagerModal.tsx`: Creación, duplicación y edición de perfiles por serie (fuentes por rol, carga de fuentes `.ttf/.otf/.woff2` y glosario de la serie).
   - `AIPipelineModal.tsx`: Configuración de motores IA, proveedores Cloud, selector de modelos + ID personalizado, prueba de velocidad y ejecución paso a paso o completa.
   - `ShareTesterModal.tsx`: Generación de enlaces `#tester=...`, exportación `.mtyper-key.json` e instrucciones de despliegue/túnel.
   - `ErrorBoundary.tsx` y `DiagnosticsMonitor.tsx`: Recuperación ante fallos de React sin pantalla blanca + indicador flotante en tiempo real (**Sistema OK / Avisos / Errores**) con chequeos de salud (Entorno Desktop/Web, WebGPU/WASM, caché MI-GAN/LaMa, IndexedDB, RAM JS Heap) y log filtrable con exportación JSON y ocultado automático de API Keys (`src/services/error-monitor.ts`).

4. **`electron/` y `public/` (Programa de Escritorio + PWA):**
   - `electron/main.cjs` y `electron/preload.cjs`: App de escritorio nativa sobre Electron con servidor local interno para `dist/`, proxy `/nvidia-api/*` integrado (cero CORS en escritorio), menú nativo (`Diagnóstico → DevTools / Carpeta de logs`) y guardado persistente de crashes en `%APPDATA%/manga-typer/logs/diagnostics.log`.
   - `public/manifest.webmanifest` y `public/icon.svg`: Permite instalar la app como PWA independiente desde Chrome/Edge.
   - Scripts en `package.json`: `npm run desktop` (abre ventana nativa) y `npm run desktop:build` (genera `.exe` portable Windows x64 en `release/`).

---

## 2. Pipeline IA Híbrido (Gemini + NVIDIA NIM + Tesseract + FastAPI)

### Modos de ejecución soportados
1. **Híbrido Sin Python (`browser-hybrid`, recomendado):**
   - **Visión Recortes (OCR + Traducción + Rol en 1 llamada):** Recorta cada `BoundingBox` a JPEG de máx. **`384px`** (calidad `0.82`) y los envía en bloque a **NVIDIA NIM** o **Google Gemini**.
   - **Tesseract Local + Traducción API:** Ejecuta OCR offline en Web Worker (ideal en **Inglés**, ~0.4 s) y envía solo texto plano + glosario al LLM para traducir y clasificar roles.
2. **Servidor IA Local (`backend-server`, opcional):**
   - Backend FastAPI en `backend/main.py` (`POST /api/ocr`, `POST /api/inpaint`, `POST /api/translate`, `GET /api/health`) con carga perezosa de `manga-ocr`, `simple-lama-inpainting` (fallback Pillow/NumPy), Gemini y NVIDIA NIM.
3. **Demo Offline (`local-demo`):** Simulación instantánea sin red ni credenciales.

### Modelos activos y optimizaciones de NVIDIA NIM
| Uso | Modelo por defecto (Free Endpoint) | Timeout | Parámetros clave |
| --- | --- | --- | --- |
| Visión / OCR de recortes | `nvidia/nemotron-3.5-super-vl-120b-a12b` | `45 000 ms` (45 s) | `chat_template_kwargs: { enable_thinking: false }`, `temperature: 0.2`, `max_tokens: 1024`, recortes `384px` JPEG `0.82`, **1 reintento automático** tras 1.5 s ante timeout o `429/502/503/504` |
| Traducción solo texto + glosario | `nvidia/riva-translate-4b-instruct-v2` | `20 000 ms` (20 s) | `chat_template_kwargs: { enable_thinking: false }`, salida JSON estructurada `[{ id, translatedText, role }]` |
| Override manual | Input `ID de modelo personalizado` | Según modo | Persistido en `localStorage`, tiene prioridad sobre el selector |

### Estabilidad, Concurrencia y Fallback
- **Cola Secuencial FIFO (`concurrencia = 1`):** En `AIPipelineOrchestrator.runSingleBubbleAutoOcr`, dibujar múltiples globos seguidos con `Auto-OCR al dibujar` encola las llamadas de una en una para no saturar el Free Endpoint ni provocar timeouts encadenados. Siempre limpia el estado del globo en `finally`.
- **Memoria de cuota en sesión (`geminiQuotaExhaustedInSession`):** En modo `auto-fallback` (`Gemini ↔ NVIDIA`), si Gemini responde `429`, la sesión recuerda el estado en memoria y salta directamente a NVIDIA NIM en los siguientes globos (se reinicia al cambiar la Gemini API Key).
- **Prueba de Conexión y Velocidad:** Botón dedicado en `AIPipelineModal.tsx` (`testNvidiaModelSpeed`) que realiza un ping mínimo (`max_tokens: 16`) y reporta latencia real en ms o saturación.
- **Sugerencia rápida para Inglés:** Al detectar idioma origen `en` con modo Visión activo, el modal sugiere cambiar en 1 clic a **Tesseract Local + Riva Translate**.

### Proxy CORS para NVIDIA NIM (Local y Producción)
NVIDIA NIM no permite llamadas directas desde el navegador por CORS. El cliente siempre llama a la ruta relativa `/nvidia-api/v1/chat/completions`:
- **En local (`vite.config.ts`):** `server.proxy['/nvidia-api']` reenvía a `https://integrate.api.nvidia.com`.
- **En producción (`functions/nvidia-api/[[path]].ts`):** Cloudflare Pages Function nativa que intercepta `/nvidia-api/*`, reenvía hacia `https://integrate.api.nvidia.com/*` conservando `Authorization: Bearer nvapi-...` y devuelve headers `Access-Control-Allow-Origin: *`.

---

## 3. Editor Multi-Página, Capas, Typesetting y Perfiles

- **Capítulos Multi-Página e IndexedDB:**
  - Subida por lote (`<input multiple>` o Drag & Drop) con ordenamiento natural (`01.jpg`, `02.jpg`, `10.jpg`).
  - Persistencia automática por página en `IndexedDB` (`id`, `fileName`, `rawImage`, `inpaintedImage`, `balloons`, `customLayers`, `brushStrokes`).
  - Exportación completa del estado editable a `.mtyper.json` y renderizado de capítulo final a `.zip` con todas las páginas en resolución nativa.
- **Sistema de Capas Dinámicas (`src/core/types/layers.ts`):**
  - Capas base (`Página Raw`, `Inpainting`, `Typesetting`, `Guías`) + capas personalizadas (`+ Capa Pincel / Redraw`, `+ Capa Texto Libre / SFX`).
  - Control de Z-order (Subir/Bajar), opacidad (`0%–100%`), visibilidad, bloqueo (candado) y renombrado con doble clic.
  - La herramienta **Pincel (`P`)** respeta la capa raster activa, su bloqueo y su opacidad, con modos **Blanco**, **Negro** y **Screentone** + `Ctrl+Z`.
- **Typesetting y Texto Flotante:**
  - Rol **`floating` ("Texto Flotante / Sin Globo")** con relleno claro, contorno oscuro grueso (`strokeWidth: 3`), `paddingRatio` compacto (`0.05`) y tamaño mínimo elevado para preservar presencia visual en webtoons.
  - **Escala de Fuente (`50% – 200%`)** por globo en `InspectorPanel.tsx` y recálculo en vivo al redimensionar cajas en el lienzo.
  - **Degradados (`linear` / `radial`)** por rol o por globo con presets rápidos.
- **Perfiles por Serie:**
  - Presets incluidos: *Shōnen Acción Clásico*, *Seinen Noir* y *Webtoon Moderno*.
  - Creación/duplicación desde la barra superior, fuentes personalizadas `.ttf/.otf/.woff2`, glosario integrado por serie y exportación/importación `.profile.json`.

---

## 4. Guiones de Traducción y Modo Tester

- **Exportación e Importación de Guiones (`src/services/script-exporter.ts`):**
  - Exporta página actual o capítulo completo en **TXT / Markdown** (agrupado por página y numerado `#1 [Rol]`) o **CSV con BOM UTF-8** (compatible directo con Excel sin corromper tildes ni `ñ`).
  - Importa correcciones desde `.txt` o `.csv` reinyectando las traducciones por página e ID sin alterar las coordenadas en el lienzo.
- **Selector Rápido de Idiomas:** Visible directamente en `EditorToolbar.tsx` (`Idioma: Origen → Destino`) sincronizado con `localStorage` y `AIPipelineModal.tsx`.
- **Compartir / Modo Tester (`src/services/tester-share.ts` y `ShareTesterModal.tsx`):**
  - Genera un enlace `#tester=...` (base64 URL-safe) o descarga un archivo `tester-config.mtyper-key.json` con configuración de perfil, proveedor e idiomas (**sin incluir claves API**; los archivos antiguos con claves siguen importándose ignorando las claves).
  - **Seguridad:** `*.mtyper-key.json` está excluido en `.gitignore`.

---

## 5. Comandos de Desarrollo, Pruebas y Despliegue

```bash
# Instalar dependencias
npm install

# Desarrollo local (puerto por defecto 5185, con proxy /nvidia-api integrado)
npm run dev

# Verificar pureza de src/core/ (sin DOM ni React)
npm run typecheck:core

# Ejecutar suite de tests unitarios (Vitest: 21 archivos, 91 pruebas)
npm test

# Preparar modelo empaquetado coreano y compilar .exe portable firmado
npm run prepare:models
npm run desktop:build:signed

# Verificación completa de tipos + bundle de producción en dist/
npm run build

# Desplegar a Cloudflare Pages (incluye functions/nvidia-api/[[path]].ts)
npm run deploy:cf
```

---

## 6. Estructura del Repositorio

```text
├── functions/
│   └── nvidia-api/[[path]].ts      # Proxy CORS nativo en Cloudflare Pages
├── backend/                        # Backend opcional Python (FastAPI)
│   ├── main.py                     # /api/health, /api/ocr, /api/inpaint, /api/translate
│   ├── requirements.txt
│   └── .env.example
├── src/
│   ├── core/                       # Lógica pura TS (0 DOM, validada por tsconfig.core.json)
│   │   ├── drivers/render-driver.ts
│   │   ├── engine/{auto-fit,line-breaker}.ts (+ tests)
│   │   └── types/{layers,project-profile}.ts (+ tests)
│   ├── services/                   # Konva, OCR Worker, Inpainter, Gemini, NVIDIA NIM, IndexedDB, ZIP, Guiones
│   ├── components/                 # UI React + Tailwind CSS v4
│   └── data/presets/               # Perfiles JSON iniciales
├── PROJECT_HANDOFF.md              # Este documento de continuidad técnica
├── README.md                       # Guía rápida de instalación y uso
├── tsconfig.core.json              # Regla estricta sin DOM para src/core/
├── tsconfig.json
└── vite.config.ts                  # Alias (@core, @services, @components, @data) + Proxy /nvidia-api
```

---

## 7. Notas para Futuros Colaboradores

- **Invariante obligatorio:** Antes de abrir un PR o desplegar, ejecutar siempre `npm test` y `npm run build` (que incluye `tsconfig.core.json`).
- **Nunca guardar claves reales en el repo:** Las claves (`nvapi-...`, `AIzaSy...`) solo viven en `localStorage` del usuario, en `backend/.env` (ignorado por Git) o en archivos `.mtyper-key.json` compartidos fuera del control de versiones.
- **Estado de despliegue en Cloudflare Pages:** Proyecto `manga-typer` (`https://manga-typer.pages.dev`). Cada cambio en `functions/` o `src/` se publica con `npm run deploy:cf`.

---

## 8. Pendientes de OCR (Coreano y Japonés — después de la presentación)

> **Orden acordado:** primero **coreano**, luego **japonés**, **después de la presentación**. No tocar código todavía hasta iniciar esta fase.

1. **OCR coreano (integrado en `feat/ui-photoshop-layout`):** integrado `PaddlePaddle/PP-OCRv5_mobile_det_onnx` (`inference.onnx`, licencia **Apache-2.0**, SHA-256 `a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d`, 4.6 MB, empaquetado para el `.exe` vía `scripts/ensure-bundled-models.cjs` + `extraResources`, aviso en `THIRD_PARTY_LICENSES.md`) + `cropPad=4` **exclusivamente para `ko`** (umbral dudoso `0.78`; `en` y `ja` sin cambios).
   - *Validación con código integrado:* **VAL (`val-01..03.png`, páginas generadas)** comprobada con cifras idénticas al benchmark congelado (`CER total 8.10%`, `CER letras 1.94%`, `21/41` exactos) y limpieza real antes/después comprobada sobre las 3 páginas de VAL. **DEV (`Tira-01..03.jpg`) NO recomprobado tras la integración** (las 3 imágenes originales no estaban disponibles en disco).
2. **OCR japonés:** probar `manga-ocr` en local vía `onnxruntime-node` (`mayocream/manga-ocr-onnx`, licencia **Apache-2.0**, ~441 MB, descarga bajo demanda solo al usar japonés) y compararlo frente al lector actual, poniendo especial foco en **texto vertical**.
3. **Verificación conjunta de limpieza (Cleaner):** en ambos idiomas (coreano y japonés), comprobar también la calidad de limpieza en modo Híbrido, ya que la máscara segura para IA depende directamente de las líneas de texto que detecta PP-OCR.
4. **Adaptar el script de medición (`scripts/benchmark-ocr-en.cjs`):** generalizar el harness actual —hoy orientado a inglés— para medir de forma reproducible coreano y japonés (incluyendo normalización/métricas adecuadas por idioma y separación DEV/VAL).

---

## 9. Hoja de Ruta Aprobada (UI, Historial, Multiselección y Limpieza Avanzada)

> **Regla:** No mostrar botones ni menús de funciones que todavía no existan. Cada bloque se implementa por fases pequeñas con tests, `typecheck:core` y build.

1. **Reorganización de interfaz estilo Photoshop (en curso en `feat/ui-photoshop-layout`):**
   - Paso 1 (hecho): barra inferior unificada (páginas + zoom + guardado + diagnóstico) y lienzo sin pastillas flotantes.
   - Paso 4 (hecho): dock derecho unificado y plegable (`Propiedades` arriba con rol + texto traducido + OCR siempre visibles y 4 secciones plegables recordadas por globo; `Globos / Capas` abajo en filas compactas, probado a `1366×768`).
   - Paso 2: barra vertical de herramientas a la izquierda + barra superior contextual de opciones.
   - Paso 3: barra superior compacta en 1 línea (`Archivo`, `Perfil`, `Compartir` + selector rápido de idiomas + acciones IA claras) y confirmación antes de reemplazar trabajo abierto al subir imágenes.
   - Paso 5: atajos pulidos (`B = Pincel`, `N = Nuevo Globo`, `P` como alternativa, protección de `Supr`/`Retroceso` en campos editables) + modo **"Ajustar al ancho"** en el zoom para páginas largas tipo webtoon.
2. **Tarea 6 — Guardado seguro:** imágenes almacenadas como `Blob` en IndexedDB, separadas por página, guardando solo páginas modificadas y migrando sesiones anteriores sin pérdida de datos.
3. **Tarea 7 — Deshacer / Rehacer (`Ctrl+Z` / `Ctrl+Y`):**
   - Historial unificado por página para globos, texto, limpieza (`inpaintedImage`) y trazos de pincel.
   - **Límite de memoria para deshacer imágenes limpiadas:** tope configurable de snapshots raster en memoria (descarte LRU de los más antiguos) para no disparar el consumo de RAM al limpiar capítulos largos.
4. **Tarea 7b — Selección múltiple de globos (después de Deshacer / Rehacer):**
   - **Selección:** clic = uno; `Ctrl+clic` = sumar o quitar; `Shift+clic` = rango continuo en la lista de Globos; arrastrar en zona vacía con `Seleccionar` = recuadro (*marquee*); `Ctrl+A` = todos los globos de la página (nunca intercepta `Ctrl+A` dentro de campos de texto); `Esc` = quitar selección.
   - **Acciones en bloque:** mover, borrar, cambiar rol, cambiar estilo, limpiar y traducir (enviando los seleccionados en una sola petición).
   - **Reglas de seguridad:** no modificar nunca los globos bloqueados (ni los de capas bloqueadas); cada acción en bloque se deshace con **un solo `Ctrl+Z`**; el texto traducido se sigue editando únicamente de uno en uno.
5. **Tarea 8 — Herramientas avanzadas de limpieza y retoque:**
   - **Borrar con IA / Pincel de máscara:** pintar la zona a corregir y relanzar el inpainting IA solo sobre esa máscara.
   - **Cuentagotas:** muestrear color exacto de la página para pincel o texto.
   - **Clonar:** clonar textura/fondo de la página para retoques finos.
   - **Restaurar original:** pincel que recupera píxeles de la página Raw sobre áreas limpiadas.

