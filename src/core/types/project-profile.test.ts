import { describe, expect, it } from 'vitest';
import shonenPreset from '../../data/presets/shonen-action.json';
import {
  resolveBubbleStyle,
  validateProjectProfile,
  type MangaBubble,
  type ProjectProfile,
} from './project-profile';

describe('project-profile validator and gradient resolution', () => {
  it('validates a complete project profile JSON cleanly', () => {
    const res = validateProjectProfile(shonenPreset);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.id).toBe('shonen-action');
      expect(res.profile.styles.dialogue.font.primaryFamily).toBe('CC Wild Words');
    }
  });

  it('accepts gradient fill definitions on roles and overrides', () => {
    const cloned = structuredClone(shonenPreset) as unknown as ProjectProfile;
    cloned.styles.sfx.fillGradient = {
      enabled: true,
      type: 'linear',
      angle: 180,
      stops: [
        { offset: 0, color: '#fde047' },
        { offset: 0.5, color: '#f97316' },
        { offset: 1, color: '#dc2626' },
      ],
    };

    const res = validateProjectProfile(cloned);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.styles.sfx.fillGradient?.stops).toHaveLength(3);

      const bubble: MangaBubble = {
        id: 'sfx-1',
        bbox: { x: 0, y: 0, width: 200, height: 100 },
        shape: 'rectangle',
        role: 'sfx',
        sourceText: 'ドン',
        translatedText: '¡BOOM!',
      };
      const resolved = resolveBubbleStyle(res.profile, bubble);
      expect(resolved.fillGradient?.enabled).toBe(true);
      expect(resolved.fillGradient?.type).toBe('linear');
    }
  });

  it('rejects malformed profile JSON with a descriptive error', () => {
    const missingName = validateProjectProfile({ styles: {} });
    expect(missingName.ok).toBe(false);

    const invalidRoles = validateProjectProfile({ name: 'Broken', styles: { dialogue: {} } });
    expect(invalidRoles.ok).toBe(false);
  });
});
