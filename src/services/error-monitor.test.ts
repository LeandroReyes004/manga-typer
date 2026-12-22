import { describe, expect, it } from 'vitest';
import { redactSecrets } from './error-monitor';

describe('error-monitor secret redaction', () => {
  it('redacts NVIDIA NIM, Gemini, Bearer, and query key secrets', () => {
    const raw =
      'Failed POST /nvidia-api with Authorization: Bearer nvapi-abc123456789XYZ and https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSySecretToken123456';
    const clean = redactSecrets(raw);

    expect(clean).not.toContain('nvapi-abc123456789XYZ');
    expect(clean).not.toContain('AIzaSySecretToken123456');
    expect(clean).toContain('***REDACTED***');
  });
});
