import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { MultiverseConfigPartialSchema, MultiverseConfigSchema } from '../../src/schemas/multiverse.config.schema';

describe('Multiverse preset configuration schema', () => {
  it('keeps presets and defaultPreset optional', () => {
    const config = MultiverseConfigSchema.parse({});
    expect(config).not.toHaveProperty('presets');
    expect(config).not.toHaveProperty('defaultPreset');
  });

  it('accepts empty maps, entries, sparse fields, and arbitrary non-empty names', () => {
    const config = MultiverseConfigSchema.parse({
      defaultPreset: 'missing',
      presets: {
        empty: {},
        sparse: { fixer: { reasoning: 'high' } },
        constructor: { constructor: {}, agent: {} },
      },
    });

    expect(config.defaultPreset).toBe('missing');
    expect(config.presets?.empty).toEqual({});
    expect(config.presets?.sparse?.fixer).toEqual({ reasoning: 'high' });
    expect(Object.hasOwn(config.presets ?? {}, 'constructor')).toBe(true);
    expect(Object.hasOwn(config.presets?.constructor ?? {}, 'constructor')).toBe(true);
  });

  it('drops __proto__ names instead of polluting prototypes', () => {
    const config = MultiverseConfigSchema.parse(JSON.parse('{"presets":{"__proto__":{"fixer":{"modelId":"x"}},"smart":{}}}'));

    expect(Object.hasOwn(config.presets ?? {}, '__proto__')).toBe(false);
    expect(Object.hasOwn(config.presets ?? {}, 'smart')).toBe(true);
    expect(Object.getPrototypeOf(config.presets ?? {})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).fixer).toBeUndefined();
  });

  it.each([
    [{ presets: { smart: { fixer: { provider: 1 } } } }],
    [{ presets: { smart: { fixer: { unsupported: 'value' } } } }],
    [{ presets: { smart: { fixer: { reasoning: 'extreme' } } } }],
    [{ presets: { '': {} } }],
    [{ presets: { smart: { '': {} } } }],
  ])('rejects invalid preset entries: %p', value => {
    expect(() => MultiverseConfigPartialSchema.parse(value)).toThrow();
  });
});

describe('Multiverse preset subagent availability', () => {
  const schemas = [MultiverseConfigSchema, MultiverseConfigPartialSchema];

  it.each([true, false])('accepts enabled: %p on a subagent entry without model fields', enabled => {
    for (const schema of schemas) {
      expect(schema.parse({ presets: { smart: { visualizer: { enabled } } } }).presets?.smart?.visualizer).toEqual({ enabled });
    }
  });

  it('leaves an omitted enabled field absent', () => {
    for (const schema of schemas) {
      const config = schema.parse({ presets: { smart: { fixer: { reasoning: 'high' }, explorer: {} } } });
      expect(config.presets?.smart).toEqual({ fixer: { reasoning: 'high' }, explorer: {} });
    }
  });

  it.each(['false', 0, null, {}].map(value => [value]))('rejects non-boolean enabled %p at its field', enabled => {
    for (const schema of schemas) {
      const result = schema.safeParse({ presets: { smart: { fixer: { enabled } } } });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['presets', 'smart', 'fixer', 'enabled']);
    }
  });

  it.each([true, false])('accepts megamind.enabled: %p', enabled => {
    for (const schema of schemas) {
      expect(schema.parse({ presets: { smart: { megamind: { enabled } } } }).presets?.smart?.megamind).toEqual({ enabled });
    }
  });

  it('accepts model fields on the megamind entry', () => {
    for (const schema of schemas) {
      const megamind = { provider: 'p', modelId: 'm', reasoning: 'low' } as const;
      expect(schema.parse({ presets: { smart: { megamind } } }).presets?.smart?.megamind).toEqual(megamind);
    }
  });

  it('rejects an empty agent name at its path', () => {
    for (const schema of schemas) {
      const result = schema.safeParse({ presets: { smart: { '': { enabled: false } } } });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['presets', 'smart', '']);
    }
  });

  it('keeps constructor and drops __proto__ agent names', () => {
    const input = JSON.parse('{"presets":{"smart":{"constructor":{"enabled":false},"__proto__":{"enabled":false}}}}');
    for (const schema of schemas) {
      const agents = schema.parse(input).presets?.smart ?? {};
      expect(Object.keys(agents)).toEqual(['constructor']);
      expect(Object.getOwnPropertyDescriptor(agents, 'constructor')?.value).toEqual({ enabled: false });
      expect(Object.getPrototypeOf(agents)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).enabled).toBeUndefined();
    }
  });
});

describe('Multiverse generated preset JSON schema', () => {
  it('offers enabled on all preset entries and keeps the non-empty name constraint', () => {
    const schema = JSON.parse(readFileSync(new URL('../../assets/config.schema.json', import.meta.url), 'utf8'));
    const presets = schema.properties.multiverse.properties.presets;
    const agents = presets.additionalProperties;
    const subagent = agents.additionalProperties;

    expect(presets.propertyNames.minLength).toBe(1);
    expect(agents.propertyNames.minLength).toBe(1);
    expect(subagent.properties.enabled.type).toBe('boolean');
    expect(subagent.properties.enabled).not.toHaveProperty('default');
    expect(subagent.required ?? []).not.toContain('enabled');
    expect(subagent.additionalProperties).toBe(false);
    expect(agents.properties?.megamind).toBeUndefined();
  });
});

describe('Multiverse retired personal_agents configuration', () => {
  it('rejects a personal_agents key as an unrecognized field', () => {
    const partial = MultiverseConfigPartialSchema.safeParse({ personal_agents: [{ file: 'reviewer.md' }] });

    expect(partial.success).toBe(false);
    if (!partial.success) expect(partial.error.message).toContain('personal_agents');

    expect(() => MultiverseConfigSchema.parse({ personal_agents: [] })).toThrow();
  });
});
