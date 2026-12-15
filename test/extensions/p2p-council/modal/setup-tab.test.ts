import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { SetupTab } from '../../../../src/extensions/p2p-council/modal/setup-tab.ts';
import { P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { miniVimTestTheme, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support.ts';

const theme = {
  ...miniVimTestTheme,
  fg: (color: string, text: string) => `[${color}]${text}`,
} as Theme;

function variantRows(lines: string[], harness: string): string[] {
  const heading = lines.findIndex(line => line.toLowerCase().includes(`${harness} variants`));
  expect(heading).toBeGreaterThanOrEqual(0);
  const rows = lines.slice(heading + 1).map(line => line.trim());
  const end = rows.indexOf('');
  return end < 0 ? rows : rows.slice(0, end);
}

describe('SetupTab', () => {
  const config = P2pCouncilConfigSchema.parse({});

  test('reads settings on the first render and caches the defaults', () => {
    const isolated = withIsolatedVimConfig();
    try {
      const settings = join(isolated.cwd, '.pi', 'settings.json');
      const tab = new SetupTab(theme, { config, cwd: isolated.cwd, detectedMux: undefined });
      mkdirSync(dirname(settings), { recursive: true });
      writeFileSync(settings, JSON.stringify({ defaultProvider: 'example', defaultModel: 'first-render' }));

      expect(variantRows(tab.render(100), 'pi')).toEqual(['default: example/first-render']);

      writeFileSync(settings, JSON.stringify({ defaultProvider: 'example', defaultModel: 'changed' }));
      expect(variantRows(tab.render(100), 'pi')).toEqual(['default: example/first-render']);
    } finally {
      isolated.restore();
    }
  });

  test('shows terminal availability for tmux, rex, and no mux', () => {
    for (const mux of ['rex', 'tmux', undefined] as const) {
      const tab = new SetupTab(theme, { config, detectedMux: mux ? { mux, paneId: 'test-pane' } : undefined, defaults: {} });
      const status = tab.render(100).find(line => line.includes('p2p_council:'));
      if (mux) {
        expect(status).toContain('[success]');
        expect(status).toContain('enabled');
        expect(status).toContain(mux);
      } else {
        expect(status).toContain('[warning]');
        expect(status).toContain('disabled');
        expect(status).toContain('tmux');
        expect(status).toContain('rex');
      }
    }
  });

  test('shows Pi-only harness policy and renders empty or partial defaults without inventing fields', () => {
    const render = (defaults: { pi?: { reasoning: 'high' }; claude?: { effort: 'low' } }) =>
      new SetupTab(theme, { config, detectedMux: undefined, defaults }).render(100);

    const empty = render({});
    expect(empty.find(line => line.includes('Allowed harnesses'))?.split(':')[1]?.trim()).toBe('pi');
    for (const harness of ['pi', 'claude', 'gemini', 'codex']) expect(variantRows(empty, harness)).toEqual(['default']);

    const partial = render({ pi: { reasoning: 'high' }, claude: { effort: 'low' } });
    expect(variantRows(partial, 'pi')).toEqual([expect.stringMatching(/^default\W+reasoning: high\W*$/)]);
    expect(variantRows(partial, 'claude')).toEqual([expect.stringMatching(/^default\W+effort: low\W*$/)]);
    expect(variantRows(partial, 'gemini')).toEqual(['default']);
  });

  test('groups configured variants and defaults by harness', () => {
    const tab = new SetupTab(theme, {
      config: P2pCouncilConfigSchema.parse({
        externalHarnesses: ['claude', 'gemini'],
        variants: {
          pi: {
            fast: { provider: 'openai', modelId: 'gpt-fast', reasoning: 'low' },
            review: { provider: 'anthropic', modelId: 'claude-sonnet' },
          },
          claude: { deep: { model: 'opus', effort: 'high' }, lite: { effort: 'low' }, quick: { model: 'haiku' }, inherited: {} },
          gemini: { deep: { model: 'gemini-pro', effort: 'high' }, lite: { effort: 'low' }, quick: { model: 'gemini-flash' }, inherited: {} },
        },
      }),
      detectedMux: { mux: 'tmux', paneId: 'test-pane' },
      defaults: {
        pi: { provider: 'openai', modelId: 'gpt-default', reasoning: 'medium' },
        claude: { model: 'sonnet', effort: 'medium' },
        gemini: { model: 'gemini-default', effort: 'medium' },
      },
    });
    const lines = tab.render(100);
    expect(lines.find(line => line.includes('Allowed harnesses'))?.split(':')[1]?.trim().split(/,\s*/)).toEqual(['pi', 'claude', 'gemini']);
    expect(variantRows(lines, 'pi')).toEqual([
      expect.stringMatching(/^default.*openai\/gpt-default.*reasoning: medium/),
      expect.stringMatching(/^fast.*openai\/gpt-fast.*reasoning: low/),
      expect.stringMatching(/^review\W+anthropic\/claude-sonnet$/),
    ]);
    for (const [harness, defaultModel, deepModel, quickModel] of [
      ['claude', 'sonnet', 'opus', 'haiku'],
      ['gemini', 'gemini-default', 'gemini-pro', 'gemini-flash'],
    ] as const) {
      expect(variantRows(lines, harness)).toEqual([
        expect.stringMatching(new RegExp(`^default.*model: ${defaultModel}.*effort: medium`)),
        expect.stringMatching(new RegExp(`^deep.*model: ${deepModel}.*effort: high`)),
        expect.stringMatching(/^lite\W+effort: low$/),
        expect.stringMatching(new RegExp(`^quick\\W+model: ${quickModel}$`)),
        'inherited',
      ]);
    }
  });

  test('distinguishes named and explicit baseline selectors from omission', () => {
    const tab = new SetupTab(theme, {
      config: P2pCouncilConfigSchema.parse({
        variants: { pi: {
          named: { provider: 'test', modelId: 'model', reasoning: 'high', multiversePreset: 'member-only' },
          baseline: { provider: 'test', modelId: 'model', multiversePreset: 'default' },
          omitted: { provider: 'test', modelId: 'model' },
        } },
      }),
      detectedMux: undefined,
      defaults: {},
    });
    expect(variantRows(tab.render(160), 'pi')).toEqual([
      'default',
      'named: test/model (reasoning: high) · multiversePreset: member-only',
      'baseline: test/model · multiversePreset: default',
      'omitted: test/model',
    ]);
  });

  test('fits the requested dimensions and does not react to input', () => {
    const tab = new SetupTab(miniVimTestTheme, { config, detectedMux: undefined, defaults: {} });
    const lines = tab.render(20, 3);
    expect(lines).toHaveLength(3);
    expect(lines.every(line => visibleWidth(line) <= 20)).toBe(true);
    tab.handleInput('x');
    tab.handleNavigation('confirm');
    expect(tab.render(20, 3)).toEqual(lines);
    expect(tab.hints()).toEqual([]);
  });

  test('renders Codex defaults from CODEX_HOME with named overrides', () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-setup-'));
    const previous = process.env.CODEX_HOME;
    try {
      process.env.CODEX_HOME = home;
      const codexConfig = P2pCouncilConfigSchema.parse({
        externalHarnesses: ['codex'],
        variants: { codex: { deep: { model: 'gpt-deep', effort: 'high' }, lite: { effort: 'low' }, inherited: {} } },
      });
      const render = () => new SetupTab(theme, { config: codexConfig, detectedMux: undefined, cwd: home }).render(120);

      expect(variantRows(render(), 'codex')[0]).toBe('default');

      writeFileSync(join(home, 'config.toml'), 'model = "gpt-file"\nmodel_reasoning_effort = "medium"\n');
      const rows = variantRows(render(), 'codex');
      expect(rows).toEqual([
        'default · model: gpt-file · effort: medium',
        expect.stringMatching(/^deep\W+model: gpt-deep\W+effort: high$/),
        'lite · effort: low',
        'inherited',
      ]);

      writeFileSync(join(home, 'config.toml'), 'model = [broken');
      expect(variantRows(render(), 'codex')[0]).toBe('default');
    } finally {
      if (previous === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previous;
      rmSync(home, { recursive: true, force: true });
    }
  });

  test('shows Codex as not allowed when disabled while keeping its Setup section', () => {
    const lines = new SetupTab(theme, { config, detectedMux: undefined, defaults: { codex: { model: 'gpt-x' } } }).render(100);
    expect(lines.find(line => line.includes('Allowed harnesses'))).not.toContain('codex');
    expect(variantRows(lines, 'codex')).toEqual(['default · model: gpt-x']);
    const enabled = new SetupTab(theme, {
      config: P2pCouncilConfigSchema.parse({ externalHarnesses: ['codex'] }),
      detectedMux: undefined,
      defaults: {},
    }).render(100);
    expect(enabled.find(line => line.includes('Allowed harnesses'))).toContain('codex');
  });
});
