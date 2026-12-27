import { describe, expect, it } from 'vitest';
import { NAV_CATALOG } from '../../../../src/lib/navigation/navCatalog';
import { buildSystemPrompt } from '../prompt';
import { PRODUCT_FEATURES, buildProductKnowledge } from '../productKnowledge';

describe('assistant product knowledge', () => {
  it('covers every live navigation feature and detects route/name drift', () => {
    expect(Object.keys(PRODUCT_FEATURES).sort()).toEqual(NAV_CATALOG.map(e => e.key).sort());
    for (const entry of NAV_CATALOG) {
      const feature = PRODUCT_FEATURES[entry.key];
      expect(feature.label).toBe(entry.label);
      expect(feature.route).toBe(entry.to);
      expect(feature.description.length).toBeGreaterThan(20);
      if (entry.gate?.adminOnly || entry.gate?.platformAdminOnly ||
          entry.gate?.librarianOnly || entry.gate?.partnerOnly) {
        expect(feature.access).toBeTruthy();
      }
    }
  });
  it('distinguishes similarly named app surfaces', () => {
    expect(PRODUCT_FEATURES.notes.route).not.toBe(PRODUCT_FEATURES.planner.route);
    expect(PRODUCT_FEATURES.soundcloud.description).toContain('Yo Player');
    expect(PRODUCT_FEATURES.shop.description).toContain('Not the buyer Music Store');
  });
  it('supplies all knowledge to the existing assistant without asserting access', () => {
    const context = {
      firstName: 'Test', role: 'member' as const, tenantName: 'Yo-Doc',
      activeModules: [], nowIso: '2026-12-27T17:20:00Z', timezone: 'America/New_York',
      assistantName: 'Arturo', navTargets: [{ key: 'notes', label: 'Notes' }],
    };
    const prompt = buildSystemPrompt(context);
    expect(prompt).toContain('You are Arturo');
    expect(prompt).toContain('Yo-Doc');
    expect(prompt).toContain(buildProductKnowledge());
    expect(prompt).toContain('platform admin only');
    expect(prompt).toContain('not a list of granted permissions');
    expect(prompt).not.toContain('every page is available');
    expect(prompt).not.toContain('included in every workspace');
  });
});
