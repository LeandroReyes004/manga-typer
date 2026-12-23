# Third-Party Models & Licenses

This document tracks the open-source AI/OCR models bundled with or automatically downloaded by **Manga Typer & AI Editor**, along with their verified upstream sources and licenses.

---

## 1. Bundled OCR Models (included in the desktop `.exe`)

### PaddlePaddle PP-OCRv5 Mobile Text Detector (`ppocr-v5-mobile-det.onnx`)
- **Used for:** Korean (`ko`) local text-line detection in `electron/native-detector-ocr.cjs`.
- **Upstream repository:** https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx
- **Upstream file:** `inference.onnx` (`4,826,518` bytes)
- **Verified SHA-256:** `a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d`
- **Copyright:** PaddlePaddle Authors (Baidu, Inc.)
- **License:** **Apache License, Version 2.0**

> Licensed under the Apache License, Version 2.0 (the "License"); you may not use this model except in compliance with the License. You may obtain a copy of the License at:
> http://www.apache.org/licenses/LICENSE-2.0
>
> Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.

---

## 2. On-Demand Downloaded Models (cached in `%APPDATA%/manga-typer-ai-editor/models/`)

| Model | Upstream Source | License | Commercial Status |
|---|---|---|---|
| **PP-OCRv4 Line Detector** (`ppocr-v4-det.onnx`, EN/JA) | `SWHL/RapidOCR` (`PP-OCRv4/ch_PP-OCRv4_det_infer.onnx`) | Apache-2.0 | OK |
| **PP-OCRv5 English Rec** (`ppocr-en-rec.onnx`) | `monkt/paddleocr-onnx` (`languages/english/rec.onnx`) | Apache-2.0 | OK |
| **PP-OCRv5 Korean Rec** (`ppocr-ko-rec.onnx`) | `monkt/paddleocr-onnx` (`languages/korean/rec.onnx`) | Apache-2.0 | OK |
| **PP-OCRv3 Japanese Rec** (`ppocr-ja-rec.onnx`) | `itextresearch/itext-japan_PP-OCRv3_mobile_rec_infer` | Apache-2.0 | OK |
| **Comic Text & Bubble Detector** (`comic-detector-int8.onnx`) | `ogkalu/comic-text-and-bubble-detector` | Apache-2.0 | OK |
| **LaMa-Manga FP16 / INT8** (inpainting cleaner) | `mayocream/lama-manga-onnx` / Suvorov et al. LaMa | Apache-2.0 | OK |
| **AOT-Manga** (`aot-manga`, optional fast cleaner) | Community AOT-GAN manga weights | **Unclear / Unverified** | **REVIEW BEFORE COMMERCIAL SALE** |

---

## 3. Notice on GPL

No GPL or LGPL code or model weights are included in this application.
