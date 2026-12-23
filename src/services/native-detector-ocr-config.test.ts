import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRapidOcrCropPad } from './native-detector-ocr-service';
import { assessOcrReadingQuality } from './ocr-quality';

const require = createRequire(import.meta.url);
const nativeDetectorOcr = require('../../electron/native-detector-ocr.cjs') as {
  OCR_DET_SPECS: {
    v4: {
      variant: string;
      fileName: string;
      url: string;
      license: string;
    };
    v5_ko: {
      variant: string;
      fileName: string;
      url: string;
      license: string;
      expectedBytes: number;
      sha256: string;
    };
  };
  OCR_REC_SPECS: {
    en: { modelFile: string; dictFile: string; license: string };
    ko: { modelFile: string; dictFile: string; license: string };
    ja: { modelFile: string; dictFile: string; license: string };
  };
  getOcrDetectorVariantForLang: (lang?: string) => 'v4' | 'v5_ko';
  getOcrDetSpecForLang: (lang?: string) => {
    variant: string;
    fileName: string;
    url: string;
    license: string;
    expectedBytes?: number;
    sha256?: string;
  };
  isValidModelFile: (
    filePath: string,
    validation?: { minBytes?: number; expectedBytes?: number; sha256?: string },
  ) => boolean;
  resolveBundledModelPath: (
    fileName: string,
    validation?: { minBytes?: number; expectedBytes?: number; sha256?: string },
    options?: { resourcesPath?: string; bundledDir?: string },
  ) => string | null;
  downloadFileIfMissing: (
    url: string,
    destPath: string,
    label: string,
    emitProgress?: (msg: string, pct: number) => void,
    percent?: number,
    validation?: { minBytes?: number; expectedBytes?: number; sha256?: string },
  ) => Promise<string>;
};

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtyper-ocr-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Korean PP-OCRv5_mobile_det + cropPad=4 isolation (EN/JA unchanged)', () => {
  it('uses cropPad=4 ONLY for Korean and keeps cropPad=8 for English, Japanese, and auto', () => {
    expect(getRapidOcrCropPad('ko')).toBe(4);
    expect(getRapidOcrCropPad('en')).toBe(8);
    expect(getRapidOcrCropPad('ja')).toBe(8);
    expect(getRapidOcrCropPad('auto')).toBe(8);
    expect(getRapidOcrCropPad(undefined)).toBe(8);
  });

  it('selects official Apache-2.0 PP-OCRv5_mobile_det ONLY for Korean and keeps PP-OCRv4_det for EN/JA/auto', () => {
    expect(nativeDetectorOcr.getOcrDetectorVariantForLang('ko')).toBe('v5_ko');
    expect(nativeDetectorOcr.getOcrDetectorVariantForLang('en')).toBe('v4');
    expect(nativeDetectorOcr.getOcrDetectorVariantForLang('ja')).toBe('v4');
    expect(nativeDetectorOcr.getOcrDetectorVariantForLang('auto')).toBe('v4');
    expect(nativeDetectorOcr.getOcrDetectorVariantForLang(undefined)).toBe('v4');

    const koSpec = nativeDetectorOcr.getOcrDetSpecForLang('ko');
    expect(koSpec.fileName).toBe('ppocr-v5-mobile-det.onnx');
    expect(koSpec.url).toBe(
      'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/main/inference.onnx',
    );
    expect(koSpec.license).toBe('Apache-2.0');
    expect(koSpec.expectedBytes).toBe(4_826_518);
    expect(koSpec.sha256).toBe('a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d');

    const enSpec = nativeDetectorOcr.getOcrDetSpecForLang('en');
    const jaSpec = nativeDetectorOcr.getOcrDetSpecForLang('ja');
    expect(enSpec.fileName).toBe('ppocr-v4-det.onnx');
    expect(jaSpec.fileName).toBe('ppocr-v4-det.onnx');
    expect(nativeDetectorOcr.OCR_REC_SPECS.en.modelFile).toBe('ppocr-en-rec.onnx');
    expect(nativeDetectorOcr.OCR_REC_SPECS.ja.modelFile).toBe('ppocr-ja-rec.onnx');
  });

  it('keeps the Korean uncertain OCR threshold fixed at 0.78', () => {
    expect(
      assessOcrReadingQuality({
        text: '모두가 일하느라 바쁜 월요일.',
        ocrConfidence: 0.77,
        role: 'dialogue',
        sourceLang: 'ko',
      }).status,
    ).toBe('uncertain');

    expect(
      assessOcrReadingQuality({
        text: '모두가 일하느라 바쁜 월요일.',
        ocrConfidence: 0.78,
        role: 'dialogue',
        sourceLang: 'ko',
      }).status,
    ).toBe('ok');
  });
});

describe('Model bundling & partial-download integrity protection', () => {
  it('resolves valid bundled model from resources/models without downloading and rejects truncated ones', () => {
    const tmp = makeTempDir();
    const resModelsDir = path.join(tmp, 'resources', 'models');
    fs.mkdirSync(resModelsDir, { recursive: true });
    const payload = Buffer.from('valid-onnx-model-payload-for-test');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const modelFile = path.join(resModelsDir, 'ppocr-v5-mobile-det.onnx');
    fs.writeFileSync(modelFile, payload);

    const resolved = nativeDetectorOcr.resolveBundledModelPath(
      'ppocr-v5-mobile-det.onnx',
      { minBytes: 10, expectedBytes: payload.length, sha256 },
      { resourcesPath: path.join(tmp, 'resources'), bundledDir: path.join(tmp, 'empty') },
    );
    expect(resolved).toBe(modelFile);

    // Truncated bundled file must NOT be accepted
    fs.writeFileSync(modelFile, payload.subarray(0, 12));
    const rejected = nativeDetectorOcr.resolveBundledModelPath(
      'ppocr-v5-mobile-det.onnx',
      { minBytes: 10, expectedBytes: payload.length, sha256 },
      { resourcesPath: path.join(tmp, 'resources'), bundledDir: path.join(tmp, 'empty') },
    );
    expect(rejected).toBeNull();
  });

  it('rejects a truncated download, cleans up .part, leaves no corrupt model, and emits a clear warning', async () => {
    const tmp = makeTempDir();
    const destPath = path.join(tmp, 'ppocr-v5-mobile-det.onnx');
    const fullPayload = Buffer.from('full-model-bytes-expected-by-sha256');
    const fullSha = crypto.createHash('sha256').update(fullPayload).digest('hex');
    const partialPayload = fullPayload.subarray(0, 10);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': String(fullPayload.length) }),
        arrayBuffer: async () =>
          partialPayload.buffer.slice(
            partialPayload.byteOffset,
            partialPayload.byteOffset + partialPayload.byteLength,
          ),
      })),
    );

    const progressMessages: string[] = [];
    await expect(
      nativeDetectorOcr.downloadFileIfMissing(
        'https://example.invalid/inference.onnx',
        destPath,
        'PP-OCRv5 Mobile Coreano',
        (msg) => progressMessages.push(msg),
        15,
        { minBytes: 10, expectedBytes: fullPayload.length, sha256: fullSha },
      ),
    ).rejects.toThrow(/cortó|incompleta|integridad/i);

    expect(fs.existsSync(destPath)).toBe(false);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
    expect(progressMessages.some((m) => m.startsWith('Error:'))).toBe(true);
  });

  it('deletes a pre-existing corrupt file on disk and replaces it only when SHA-256 passes', async () => {
    const tmp = makeTempDir();
    const destPath = path.join(tmp, 'ppocr-v5-mobile-det.onnx');
    const validPayload = Buffer.from('verified-complete-onnx-model-bytes');
    const validSha = crypto.createHash('sha256').update(validPayload).digest('hex');

    // Simulate a leftover truncated file from an earlier crash
    fs.writeFileSync(destPath, Buffer.from('corrupt'));

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': String(validPayload.length) }),
        arrayBuffer: async () =>
          validPayload.buffer.slice(
            validPayload.byteOffset,
            validPayload.byteOffset + validPayload.byteLength,
          ),
      })),
    );

    const saved = await nativeDetectorOcr.downloadFileIfMissing(
      'https://example.invalid/inference.onnx',
      destPath,
      'PP-OCRv5 Mobile Coreano',
      undefined,
      15,
      { minBytes: 10, expectedBytes: validPayload.length, sha256: validSha },
    );

    expect(saved).toBe(destPath);
    expect(
      nativeDetectorOcr.isValidModelFile(destPath, {
        minBytes: 10,
        expectedBytes: validPayload.length,
        sha256: validSha,
      }),
    ).toBe(true);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
  });
});
