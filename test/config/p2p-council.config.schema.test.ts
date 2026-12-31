import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ConfigPartialSchema, ConfigSchema } from '../../src/schemas/config.schema.ts';
import { type P2pCouncilConfigPartial, P2pCouncilConfigPartialSchema, P2pCouncilConfigSchema } from '../../src/schemas/p2p-council.config.schema.ts';

describe('P2P Council configuration schema', () => {
  it('defaults omitted and empty widget settings to full without filling overrides', () => {
    for (const input of [{}, { widget: {} }]) {
      expect(P2pCouncilConfigSchema.parse(input).widget).toEqual({ default_view: 'full' });
      expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
    }
  });

  it.each(['full', 'compact'] as const)('accepts widget default view %s without enabling council', default_view => {
    const input = { widget: { default_view } };
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
    const config = P2pCouncilConfigSchema.parse(input);
    expect(config.widget.default_view).toBe(default_view);
    expect(config.enabled).toBe(false);
  });

  it.each(
    ['mini', '', 'FULL', 1, false, null, {}, []].map(value => [value]),
  )('rejects invalid widget default view %p at its full path', default_view => {
    for (const schema of [ConfigSchema, ConfigPartialSchema]) {
      const result = schema.safeParse({ p2p_council: { widget: { default_view } } });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['p2p_council', 'widget', 'default_view']);
    }
  });

  it('publishes the optional widget view enum and full defaults', () => {
    const schema = JSON.parse(readFileSync(new URL('../../assets/config.schema.json', import.meta.url), 'utf8'));
    const council = schema.properties.p2p_council;
    const widget = council.properties.widget;
    expect(council.default.widget).toEqual({ default_view: 'full' });
    expect(widget.default).toEqual({ default_view: 'full' });
    expect(widget.properties.default_view.enum).toEqual(['full', 'compact']);
    expect(widget.properties.default_view.default).toBe('full');
    expect(council.required ?? []).not.toContain('widget');
    expect(widget.required ?? []).not.toContain('default_view');
  });

  it('accepts the documented Pi variants and preserves selector omission', () => {
    const docs = readFileSync(new URL('../../docs/p2p-council.md', import.meta.url), 'utf8');
    const example = docs.match(/```json\n([\s\S]*?)\n```/)?.[1];
    expect(example).toBeDefined();
    const input = JSON.parse(example!);
    const config = P2pCouncilConfigSchema.parse(input.p2p_council);
    expect(config.councilLayout).toEqual({
      layout: 'float',
      float: { width: 0.7, height: 0.7, layout: 'vertical' },
    });
    const variants = config.variants.pi;
    expect(variants.reviewer?.multiversePreset).toBe('review-team');
    expect(variants.baseline?.multiversePreset).toBe('default');
    expect(variants.inherited).not.toHaveProperty('multiversePreset');
  });

  it('includes councilLayout in the generated p2p_council JSON schema', () => {
    const schema = JSON.parse(readFileSync(new URL('../../assets/config.schema.json', import.meta.url), 'utf8'));
    const councilLayout = schema.properties.p2p_council.properties.councilLayout;
    expect(councilLayout.default).toEqual({
      layout: 'default',
      float: { width: 0.7, height: 0.7, layout: 'vertical' },
    });
    expect(councilLayout.properties.layout.enum).toEqual(['default', 'float']);
    expect(councilLayout.properties.float.properties.layout.enum).toEqual(['vertical', 'horizontal', 'snap-left', 'snap-right']);
  });

  it('defaults to no external harnesses and empty variant maps', () => {
    expect(P2pCouncilConfigSchema.parse({})).toEqual({
      enabled: false,
      layout: 'inline',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
    });
    expect(P2pCouncilConfigSchema.parse({ variants: {} }).variants).toEqual({ pi: {}, claude: {}, gemini: {}, codex: {} });
  });

  it('keeps omitted fields and variant maps absent in overrides', () => {
    expect(P2pCouncilConfigPartialSchema.parse({})).toEqual({});
    expect(P2pCouncilConfigPartialSchema.parse({ variants: { claude: {} } })).toEqual({ variants: { claude: {} } });
  });

  it('resolves council layout defaults for omitted and empty settings', () => {
    const defaults = { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } } as const;
    for (const input of [{}, { councilLayout: {} }, { councilLayout: { float: {} } }]) {
      expect(P2pCouncilConfigSchema.parse(input).councilLayout).toEqual(defaults);
      expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
    }
  });

  it.each(['snap-left', 'snap-right'])('rejects %s outside float', layout => {
    const input = { councilLayout: { layout } };
    expect(P2pCouncilConfigSchema.safeParse(input).success).toBe(false);
    expect(P2pCouncilConfigPartialSchema.safeParse(input).success).toBe(false);
  });

  it('defaults float settings without filling omitted override fields', () => {
    const input = { councilLayout: { layout: 'float' } } satisfies P2pCouncilConfigPartial;
    expect(P2pCouncilConfigSchema.parse(input).councilLayout).toEqual({
      layout: 'float',
      float: { width: 0.7, height: 0.7, layout: 'vertical' },
    });
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
  });

  it('accepts a partial float dimension override', () => {
    const input = { councilLayout: { float: { width: 0.5 } } };
    expect(P2pCouncilConfigSchema.parse(input).councilLayout).toEqual({
      layout: 'default',
      float: { width: 0.5, height: 0.7, layout: 'vertical' },
    });
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
  });

  it.each([1, 0.000001])('accepts float dimensions at positive boundary %p', dimension => {
    const input = { councilLayout: { float: { width: dimension, height: dimension } } };
    expect(P2pCouncilConfigSchema.parse(input).councilLayout.float).toEqual({
      width: dimension,
      height: dimension,
      layout: 'vertical',
    });
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
  });

  it.each(['vertical', 'horizontal', 'snap-left', 'snap-right'] as const)('accepts float layout %p', layout => {
    const input = { councilLayout: { float: { layout } } };
    expect(P2pCouncilConfigSchema.parse(input).councilLayout.float.layout).toBe(layout);
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
  });

  it.each([
    [{ councilLayout: { layout: 'inline' } }, ['councilLayout', 'layout']],
    [{ councilLayout: { float: { layout: 'diagonal' } } }, ['councilLayout', 'float', 'layout']],
    ...(['width', 'height'] as const).flatMap(field =>
      [0, -0.1, 1.1, '0.5'].map<[unknown, string[]]>(value => [{ councilLayout: { float: { [field]: value } } }, ['councilLayout', 'float', field]]),
    ),
  ] satisfies [unknown, string[]][])('rejects invalid council layout settings: %p', (input, path) => {
    for (const schema of [P2pCouncilConfigSchema, P2pCouncilConfigPartialSchema]) {
      const result = schema.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(path);
    }
  });

  it('accepts Gemini as the only external harness', () => {
    const input = { externalHarnesses: ['gemini'] } satisfies P2pCouncilConfigPartial;
    expect(P2pCouncilConfigSchema.parse(input).externalHarnesses).toEqual(['gemini']);
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
  });

  it('accepts Codex opt-in, partial variants and every effort; variants alone do not enable it', () => {
    const input = {
      externalHarnesses: ['codex'],
      variants: { codex: { inherited: {}, m: { model: 'gpt-x' }, e: { effort: 'none' } } },
    } satisfies P2pCouncilConfigPartial;
    expect(P2pCouncilConfigSchema.parse(input).externalHarnesses).toEqual(['codex']);
    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
    for (const effort of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const)
      expect(P2pCouncilConfigSchema.parse({ variants: { codex: { v: { effort } } } }).variants.codex.v).toEqual({ effort });
    expect(P2pCouncilConfigSchema.parse({ variants: { codex: { v: {} } } }).externalHarnesses).toEqual([]);
  });

  it('accepts named variants with and without optional settings', () => {
    const input = {
      externalHarnesses: ['claude', 'gemini'],
      variants: {
        pi: {
          fast: { provider: 'openai', modelId: 'fast-model' },
          deep: { provider: 'openai', modelId: 'deep-model', reasoning: 'xhigh' },
        },
        claude: {
          inherited: {},
          deep: { model: 'opus', effort: 'max' },
        },
        gemini: {
          inherited: {},
          deep: { model: 'gemini-pro', effort: 'high' },
        },
      },
    } satisfies P2pCouncilConfigPartial;

    expect(P2pCouncilConfigPartialSchema.parse(input)).toEqual(input);
    expect(P2pCouncilConfigSchema.parse(input)).toEqual({
      enabled: false,
      layout: 'inline',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      variants: { ...input.variants, codex: {} },
      ...(({ variants: _v, ...rest }) => rest)(input),
    });
  });

  it.each([
    'member-only',
    'default',
    '@lineup',
    '--lineup',
    ' lineup ',
  ])('preserves nonblank Pi preset selector %p without host lookup', multiversePreset => {
    const variant = { provider: 'test', modelId: 'model', multiversePreset };
    for (const schema of [P2pCouncilConfigSchema, P2pCouncilConfigPartialSchema]) {
      expect(schema.parse({ variants: { pi: { selected: variant } } }).variants?.pi?.selected).toEqual(variant);
    }
  });

  it.each(['', ' \t\n', 1, false, null, {}, []].map(value => [value]))('rejects invalid Pi preset selector %p at its field', multiversePreset => {
    for (const schema of [P2pCouncilConfigSchema, P2pCouncilConfigPartialSchema]) {
      const result = schema.safeParse({ variants: { pi: { selected: { provider: 'test', modelId: 'model', multiversePreset } } } });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['variants', 'pi', 'selected', 'multiversePreset']);
    }
  });

  it.each([
    [{ externalHarnesses: ['pi'] }, ['externalHarnesses', 0]],
    [{ externalHarnesses: ['gemini', 'unknown'] }, ['externalHarnesses', 1]],
    [{ variants: { pi: { fast: { modelId: 'fast-model' } } } }, ['variants', 'pi', 'fast', 'provider']],
    [{ variants: { pi: { fast: { provider: 'openai' } } } }, ['variants', 'pi', 'fast', 'modelId']],
    [{ variants: { pi: { fast: { provider: '', modelId: 'fast-model' } } } }, ['variants', 'pi', 'fast', 'provider']],
    [{ variants: { pi: { fast: { provider: 'openai', modelId: '' } } } }, ['variants', 'pi', 'fast', 'modelId']],
    [{ variants: { pi: { fast: { provider: 'openai', modelId: 'fast-model', reasoning: 'max' } } } }, ['variants', 'pi', 'fast', 'reasoning']],
    [{ variants: { claude: { fast: { effort: 'minimal' } } } }, ['variants', 'claude', 'fast', 'effort']],
    [{ variants: { claude: { fast: { model: '' } } } }, ['variants', 'claude', 'fast', 'model']],
    [{ variants: { gemini: { fast: { model: '' } } } }, ['variants', 'gemini', 'fast', 'model']],
    [{ variants: { gemini: { fast: { effort: 1 } } } }, ['variants', 'gemini', 'fast', 'effort']],
    [{ variants: { gemini: { fast: { effort: 'minimal' } } } }, ['variants', 'gemini', 'fast', 'effort']],
    [{ externalHarnesses: ['codex', 'x'] }, ['externalHarnesses', 1]],
    [{ variants: { codex: { fast: { model: '' } } } }, ['variants', 'codex', 'fast', 'model']],
    [{ variants: { codex: { fast: { model: ' \t\n' } } } }, ['variants', 'codex', 'fast', 'model']],
    [{ variants: { codex: { fast: { effort: 'max' } } } }, ['variants', 'codex', 'fast', 'effort']],
  ])('rejects invalid council settings: %p', (input, path) => {
    for (const schema of [P2pCouncilConfigSchema, P2pCouncilConfigPartialSchema]) {
      const result = schema.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(path);
    }
  });
});
