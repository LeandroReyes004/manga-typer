import { describe, expect, it } from 'vitest';
import { PROJECT_PRESETS } from '../data/presets';
import { DEFAULT_AI_PIPELINE_CONFIG, type AIPipelineConfig } from './ai-pipeline';
import {
  buildTesterSharePayload,
  decodeTesterHashFromUrl,
  encodeTesterShareUrl,
  validateTesterPayload,
} from './tester-share';

describe('tester-share secret isolation and legacy import compatibility', () => {
  const sampleProfile = PROJECT_PRESETS[0];

  const configWithSecrets: AIPipelineConfig = {
    ...DEFAULT_AI_PIPELINE_CONFIG,
    mode: 'browser-hybrid',
    cloudProvider: 'gemini',
    hybridOcrEngine: 'rapidocr-native',
    geminiApiKey: 'AIzaSyFAKE_TEST_ONLY_SECRET_1234567890',
    nvidiaApiKey: 'nvapi-FAKE_TEST_ONLY_SECRET_9876543210',
    sourceLang: 'ja',
    targetLang: 'es-neutral',
  };

  it('never includes any API keys in exported payload or #tester URL', () => {
    const payload = buildTesterSharePayload(configWithSecrets, {
      includeProfile: true,
      activeProfile: sampleProfile,
    });

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('AIzaSyFAKE_TEST_ONLY_SECRET_1234567890');
    expect(serialized).not.toContain('nvapi-FAKE_TEST_ONLY_SECRET_9876543210');
    expect(serialized).not.toContain('geminiApiKey');
    expect(serialized).not.toContain('nvidiaApiKey');

    const url = encodeTesterShareUrl(payload);
    const hash = url.slice(url.indexOf('#'));
    const decoded = decodeTesterHashFromUrl(hash);
    expect(decoded).not.toBeNull();
    expect(decoded?.ok).toBe(true);
    if (decoded?.ok) {
      expect(JSON.stringify(decoded.payload)).not.toContain('AIzaSyFAKE');
      expect(JSON.stringify(decoded.payload)).not.toContain('nvapi-FAKE');
      expect(decoded.payload.profile?.id).toBe(sampleProfile.id);
      expect(decoded.payload.hybridOcrEngine).toBe('rapidocr-native');
    }
  });

  it('imports legacy .mtyper-key.json files without errors while ignoring any API keys', () => {
    const legacyFileObject = {
      version: 1,
      createdAt: '2026-12-20T12:00:00.000Z',
      mode: 'browser-hybrid',
      cloudProvider: 'gemini',
      hybridOcrEngine: 'gemini-vision-crops',
      geminiApiKey: 'AIzaSyLEGACY_KEY_MUST_BE_IGNORED_00000',
      nvidiaApiKey: 'nvapi-LEGACY_KEY_MUST_BE_IGNORED_00000',
      nvidiaModel: 'nvidia/riva-translate-4b-instruct-v2',
      sourceLang: 'ko',
      targetLang: 'es-es',
      profile: sampleProfile,
    };

    const parsed = validateTesterPayload(legacyFileObject);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sourceLang).toBe('ko');
      expect(parsed.payload.targetLang).toBe('es-es');
      expect(parsed.payload.profile?.id).toBe(sampleProfile.id);
      expect(parsed.payload.ignoredLegacyKeys).toBe(true);
      const outJson = JSON.stringify(parsed.payload);
      expect(outJson).not.toContain('LEGACY_KEY_MUST_BE_IGNORED');
      expect('geminiApiKey' in parsed.payload).toBe(false);
      expect('nvidiaApiKey' in parsed.payload).toBe(false);
    }
  });
});
