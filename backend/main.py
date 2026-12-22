"""
Manga Typer & AI Editor — FastAPI Lightweight AI Backend
Endpoints:
  - GET  /api/health     -> Connection check & available AI engines
  - POST /api/ocr        -> Lazy-loaded manga-ocr over bubble coordinates
  - POST /api/inpaint    -> Lazy-loaded SimpleLama (or Pillow/NumPy smart fallback)
  - POST /api/translate  -> Gemini 2.5 Flash structured JSON translation + role detection
"""

from __future__ import annotations

import base64
import importlib.util
import io
import json
import os
import urllib.error
import urllib.request
from typing import Dict, List, Literal, Optional

import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageDraw
from pydantic import BaseModel, Field

load_dotenv()

TextRole = Literal["dialogue", "shout", "whisper", "thought", "narration", "floating", "sfx", "sign"]
BubbleShape = Literal["ellipse", "rectangle", "spiky", "cloud", "caption"]
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_MAX_OUTPUT_TOKENS = 8192

app = FastAPI(
    title="Manga Typer AI Backend",
    version="1.0.0",
    description=f"Modular FastAPI microservice for manga OCR, LaMa inpainting, and {DEFAULT_GEMINI_MODEL} translation.",
)

cors_origins_env = os.getenv("CORS_ORIGINS", "*")
allowed_origins = (
    ["*"]
    if cors_origins_env.strip() == "*"
    else [o.strip() for o in cors_origins_env.split(",") if o.strip()]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Lazy-loaded AI engine singletons (fast startup even without GPU / weights)
# ---------------------------------------------------------------------------
_manga_ocr_instance = None
_manga_ocr_failed = False
_lama_instance = None
_lama_failed = False


def _is_pkg_installed(module_name: str) -> bool:
    return importlib.util.find_spec(module_name) is not None


def get_manga_ocr():
    global _manga_ocr_instance, _manga_ocr_failed
    if _manga_ocr_instance is not None or _manga_ocr_failed:
        return _manga_ocr_instance
    try:
        from manga_ocr import MangaOcr  # type: ignore

        _manga_ocr_instance = MangaOcr()
        return _manga_ocr_instance
    except Exception:
        _manga_ocr_failed = True
        return None


def get_simple_lama():
    global _lama_instance, _lama_failed
    if _lama_instance is not None or _lama_failed:
        return _lama_instance
    try:
        from simple_lama_inpainting import SimpleLama  # type: ignore

        _lama_instance = SimpleLama()
        return _lama_instance
    except Exception:
        _lama_failed = True
        return None


# ---------------------------------------------------------------------------
# Request / Response Schemas
# ---------------------------------------------------------------------------
class BoundingBoxModel(BaseModel):
    x: float
    y: float
    width: float
    height: float
    rotation: Optional[float] = 0


class BubbleBoxInput(BaseModel):
    id: Optional[str] = None
    bbox: BoundingBoxModel
    shape: BubbleShape = "ellipse"
    role: TextRole = "dialogue"


class OcrRequest(BaseModel):
    image: str
    width: Optional[int] = None
    height: Optional[int] = None
    boxes: Optional[List[BubbleBoxInput]] = None


class DetectedRegionResponse(BaseModel):
    id: Optional[str] = None
    bbox: BoundingBoxModel
    shape: BubbleShape = "ellipse"
    role: TextRole = "dialogue"
    sourceText: str
    confidence: float = 0.95


class OcrResponse(BaseModel):
    engine: str
    regions: List[DetectedRegionResponse]


class InpaintRequest(BaseModel):
    image: str
    mask: Optional[str] = None
    boxes: Optional[List[BubbleBoxInput]] = None


class InpaintResponse(BaseModel):
    engine: str
    image: str


class TranslateItemInput(BaseModel):
    id: str
    text: str
    role: Optional[TextRole] = None


class TranslateRequest(BaseModel):
    items: List[TranslateItemInput]
    glossary: Dict[str, str] = Field(default_factory=dict)
    seriesTitle: str = "Manga"
    sourceLang: str = "ja"
    targetLang: str = "es"
    provider: Literal["auto", "gemini", "nvidia"] = "auto"
    nvidiaModel: Optional[str] = None


class TranslatedBubbleOutput(BaseModel):
    id: str
    translatedText: str
    role: TextRole


class GeminiBatchSchema(BaseModel):
    items: List[TranslatedBubbleOutput]


class TranslateResponse(BaseModel):
    engine: str
    items: List[TranslatedBubbleOutput]


# ---------------------------------------------------------------------------
# Image Utilities
# ---------------------------------------------------------------------------
def decode_base64_image(data_url: str) -> Image.Image:
    encoded = data_url.split(",", 1)[1] if "," in data_url else data_url
    raw = base64.b64decode(encoded)
    return Image.open(io.BytesIO(raw)).convert("RGB")


def encode_image_to_data_url(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def build_mask_from_boxes(
    width: int, height: int, boxes: List[BubbleBoxInput]
) -> Image.Image:
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    for item in boxes:
        bx, by = item.bbox.x, item.bbox.y
        bw, bh = item.bbox.width, item.bbox.height
        if item.shape in ("rectangle", "caption"):
            pad_x, pad_y = bw * 0.06, bh * 0.06
            draw.rectangle(
                [bx + pad_x, by + pad_y, bx + bw - pad_x, by + bh - pad_y],
                fill=255,
            )
        else:
            pad_x = bw * (0.14 if item.shape == "spiky" else 0.08)
            pad_y = bh * (0.14 if item.shape == "spiky" else 0.08)
            draw.ellipse(
                [bx + pad_x, by + pad_y, bx + bw - pad_x, by + bh - pad_y],
                fill=255,
            )
    return mask


def smart_pillow_inpaint(
    image: Image.Image, boxes: Optional[List[BubbleBoxInput]], mask: Image.Image
) -> Image.Image:
    """
    Fast, dependency-light fallback when SimpleLama weights are unavailable.
    Samples the brightest perimeter pixels of each balloon (manga paper tone)
    and fills the masked interior cleanly.
    """
    result = image.copy()
    arr = np.array(result)
    draw = ImageDraw.Draw(result)
    h, w = arr.shape[:2]

    if boxes:
        for item in boxes:
            x1 = max(0, int(item.bbox.x))
            y1 = max(0, int(item.bbox.y))
            x2 = min(w - 1, int(item.bbox.x + item.bbox.width))
            y2 = min(h - 1, int(item.bbox.y + item.bbox.height))
            if x2 <= x1 + 4 or y2 <= y1 + 4:
                continue

            patch = arr[y1:y2, x1:x2]
            luminance = 0.299 * patch[:, :, 0] + 0.587 * patch[:, :, 1] + 0.114 * patch[:, :, 2]
            bright_pixels = patch[luminance >= np.percentile(luminance, 80)]
            if bright_pixels.size > 0:
                med = np.median(bright_pixels, axis=0).astype(int)
                fill_rgb = (int(med[0]), int(med[1]), int(med[2]))
            else:
                fill_rgb = (252, 252, 252)

            bw = x2 - x1
            bh = y2 - y1
            if item.shape in ("rectangle", "caption"):
                draw.rectangle(
                    [x1 + bw * 0.05, y1 + bh * 0.05, x2 - bw * 0.05, y2 - bh * 0.05],
                    fill=fill_rgb,
                )
            else:
                inset = 0.14 if item.shape == "spiky" else 0.08
                draw.ellipse(
                    [x1 + bw * inset, y1 + bh * inset, x2 - bw * inset, y2 - bh * inset],
                    fill=fill_rgb,
                )
        return result

    # Mask-only fallback
    mask_arr = np.array(mask) > 127
    arr[mask_arr] = [252, 252, 252]
    return Image.fromarray(arr)


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health_check():
    gemini_key = bool(os.getenv("GEMINI_API_KEY", "").strip())
    nvidia_key = bool(os.getenv("NVIDIA_API_KEY", "").strip())
    return {
        "status": "ok",
        "geminiConfigured": gemini_key,
        "geminiModel": os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL),
        "nvidiaConfigured": nvidia_key,
        "nvidiaModel": os.getenv("NVIDIA_MODEL", "nvidia/riva-translate-4b-instruct-v2"),
        "mangaOcrInstalled": _is_pkg_installed("manga_ocr"),
        "lamaInstalled": _is_pkg_installed("simple_lama_inpainting"),
        "loadedEngines": {
            "mangaOcr": _manga_ocr_instance is not None,
            "simpleLama": _lama_instance is not None,
        },
    }


@app.post("/api/ocr", response_model=OcrResponse)
def run_ocr(payload: OcrRequest):
    try:
        image = decode_base64_image(payload.image)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Imagen base64 inválida: {exc}") from exc

    img_w, img_h = image.size
    boxes = payload.boxes

    # If the caller didn't send pre-drawn boxes, provide standard heuristic regions
    if not boxes:
        boxes = [
            BubbleBoxInput(
                bbox=BoundingBoxModel(
                    x=round(img_w * 0.56),
                    y=round(img_h * 0.055),
                    width=round(img_w * 0.34),
                    height=round(img_h * 0.19),
                ),
                shape="ellipse",
                role="dialogue",
            ),
            BubbleBoxInput(
                bbox=BoundingBoxModel(
                    x=round(img_w * 0.08),
                    y=round(img_h * 0.085),
                    width=round(img_w * 0.28),
                    height=round(img_h * 0.15),
                ),
                shape="cloud",
                role="thought",
            ),
            BubbleBoxInput(
                bbox=BoundingBoxModel(
                    x=round(img_w * 0.54),
                    y=round(img_h * 0.39),
                    width=round(img_w * 0.38),
                    height=round(img_h * 0.20),
                ),
                shape="spiky",
                role="shout",
            ),
            BubbleBoxInput(
                bbox=BoundingBoxModel(
                    x=round(img_w * 0.07),
                    y=round(img_h * 0.42),
                    width=round(img_w * 0.30),
                    height=round(img_h * 0.12),
                ),
                shape="rectangle",
                role="narration",
            ),
            BubbleBoxInput(
                bbox=BoundingBoxModel(
                    x=round(img_w * 0.14),
                    y=round(img_h * 0.70),
                    width=round(img_w * 0.30),
                    height=round(img_h * 0.17),
                ),
                shape="ellipse",
                role="whisper",
            ),
        ]

    ocr_engine = get_manga_ocr()
    regions: List[DetectedRegionResponse] = []

    for item in boxes:
        left = max(0, int(item.bbox.x))
        top = max(0, int(item.bbox.y))
        right = min(img_w, int(item.bbox.x + item.bbox.width))
        bottom = min(img_h, int(item.bbox.y + item.bbox.height))

        if right <= left + 4 or bottom <= top + 4:
            continue

        crop = image.crop((left, top, right, bottom))
        if ocr_engine is not None:
            try:
                extracted = str(ocr_engine(crop)).strip()
            except Exception:
                extracted = ""
            confidence = 0.94
        else:
            extracted = "[Instala manga-ocr para extracción automática]"
            confidence = 0.5

        regions.append(
            DetectedRegionResponse(
                id=item.id,
                bbox=item.bbox,
                shape=item.shape,
                role=item.role,
                sourceText=extracted,
                confidence=confidence,
            )
        )

    return OcrResponse(
        engine="manga-ocr" if ocr_engine is not None else "fallback-no-ocr-weights",
        regions=regions,
    )


@app.post("/api/inpaint", response_model=InpaintResponse)
def run_inpaint(payload: InpaintRequest):
    try:
        image = decode_base64_image(payload.image)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Imagen base64 inválida: {exc}") from exc

    img_w, img_h = image.size
    if payload.mask:
        mask = decode_base64_image(payload.mask).convert("L").resize((img_w, img_h))
    elif payload.boxes:
        mask = build_mask_from_boxes(img_w, img_h, payload.boxes)
    else:
        raise HTTPException(
            status_code=400,
            detail="Debes enviar `mask` (base64) o `boxes` para ejecutar inpainting.",
        )

    lama = get_simple_lama()
    if lama is not None:
        try:
            cleaned = lama(image, mask)
            return InpaintResponse(
                engine="simple-lama-inpainting",
                image=encode_image_to_data_url(cleaned),
            )
        except Exception:
            pass

    cleaned = smart_pillow_inpaint(image, payload.boxes, mask)
    return InpaintResponse(
        engine="pillow-numpy-fallback",
        image=encode_image_to_data_url(cleaned),
    )


def _translate_via_nvidia_nim(
    api_key: str,
    model_name: str,
    system_prompt: str,
    user_prompt: str,
) -> TranslateResponse:
    url = "https://integrate.api.nvidia.com/v1/chat/completions"
    body = json.dumps(
        {
            "model": model_name,
            "temperature": 0.3,
            "max_tokens": 2048,
            "messages": [
                {
                    "role": "system",
                    "content": (
                        system_prompt
                        + '\nResponde ÚNICAMENTE con un JSON válido: {"items": [{"id": "...", "translatedText": "...", "role": "dialogue|shout|whisper|thought|narration|sfx|sign"}]}.'
                    ),
                },
                {"role": "user", "content": user_prompt},
            ],
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            raw_body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_text = exc.read().decode("utf-8", errors="ignore")
        raise HTTPException(
            status_code=exc.code if 400 <= exc.code < 600 else 502,
            detail=f"NVIDIA NIM ({exc.code}): {err_text or exc.reason}",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Error al consultar NVIDIA NIM ({model_name}): {exc}",
        ) from exc

    content = (
        raw_body.get("choices", [{}])[0]
        .get("message", {})
        .get("content", "")
        .strip()
    )
    if content.startswith("```"):
        content = content.strip("`").lstrip("json").strip()

    parsed = GeminiBatchSchema.model_validate_json(content)
    return TranslateResponse(engine=f"nvidia:{model_name}", items=parsed.items)


@app.post("/api/translate", response_model=TranslateResponse)
def run_translate(payload: TranslateRequest):
    gemini_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    if not payload.items:
        return TranslateResponse(engine=gemini_model, items=[])

    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    nvidia_key = os.getenv("NVIDIA_API_KEY", "").strip()
    nvidia_model = (
        (payload.nvidiaModel or "").strip()
        or os.getenv("NVIDIA_MODEL", "nvidia/riva-translate-4b-instruct-v2").strip()
        or "nvidia/riva-translate-4b-instruct-v2"
    )

    if not gemini_key and not nvidia_key:
        raise HTTPException(
            status_code=400,
            detail="Falta GEMINI_API_KEY o NVIDIA_API_KEY en backend/.env para usar /api/translate.",
        )

    glossary_block = "\n".join(
        f"- {src} => {dst}" for src, dst in payload.glossary.items() if src.strip() and dst.strip()
    )

    system_prompt = (
        f"Eres un traductor y adaptador editorial profesional de manga ({payload.sourceLang} -> {payload.targetLang}) "
        f'para la obra "{payload.seriesTitle}".\n'
        "Reglas:\n"
        "1. Traduce cada globo con español natural, expresivo y conciso para caber en globos de manga.\n"
        "2. Clasifica automáticamente el rol tipográfico más adecuado de cada globo entre: "
        "dialogue, shout, thought, whisper, narration, sfx, sign.\n"
        "3. Respeta estrictamente el glosario de nombres/técnicas si se proporciona.\n"
        "4. Mantén exactamente el mismo `id` recibido en cada elemento."
    )
    if glossary_block:
        system_prompt += f"\n\nGlosario obligatorio:\n{glossary_block}"

    user_prompt = json.dumps(
        {
            "bubbles": [
                {"id": item.id, "sourceText": item.text, "hintRole": item.role}
                for item in payload.items
            ]
        },
        ensure_ascii=False,
    )

    # Explicit NVIDIA NIM provider or fallback when only NVIDIA_API_KEY is configured
    if payload.provider == "nvidia" or (payload.provider == "auto" and not gemini_key and nvidia_key):
        if not nvidia_key:
            raise HTTPException(
                status_code=400,
                detail="Falta NVIDIA_API_KEY en backend/.env para usar NVIDIA NIM.",
            )
        return _translate_via_nvidia_nim(nvidia_key, nvidia_model, system_prompt, user_prompt)

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore
    except ImportError as exc:
        if payload.provider == "auto" and nvidia_key:
            return _translate_via_nvidia_nim(nvidia_key, nvidia_model, system_prompt, user_prompt)
        raise HTTPException(
            status_code=500,
            detail="El paquete `google-genai` no está instalado. Ejecuta: pip install -r requirements.txt",
        ) from exc

    try:
        client = genai.Client(api_key=gemini_key)
        config_kwargs = {
            "system_instruction": system_prompt,
            "response_mime_type": "application/json",
            "response_schema": GeminiBatchSchema,
            "max_output_tokens": GEMINI_MAX_OUTPUT_TOKENS,
        }
        if hasattr(types, "ThinkingConfig"):
            config_kwargs["thinking_config"] = types.ThinkingConfig(
                thinking_level="minimal",
                include_thoughts=False,
            )
        response = client.models.generate_content(
            model=gemini_model,
            contents=user_prompt,
            config=types.GenerateContentConfig(**config_kwargs),
        )

        raw_text = response.text or "{}"
        parsed = GeminiBatchSchema.model_validate_json(raw_text)
        return TranslateResponse(engine=gemini_model, items=parsed.items)
    except Exception as exc:
        if payload.provider == "auto" and nvidia_key:
            return _translate_via_nvidia_nim(nvidia_key, nvidia_model, system_prompt, user_prompt)
        raise HTTPException(
            status_code=502,
            detail=f"Error al consultar Gemini ({gemini_model}): {exc}",
        ) from exc


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
