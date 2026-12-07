import { describe, expect, test } from 'bun:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { SetupTab } from '../../../../src/extensions/p2p-council/modal/setup-tab.ts';
import { P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { miniVimTestTheme } from '../../../libs/mini-vim-test-support.ts';

const theme = {
  ...miniVimTestTheme,
  fg: (color: string, text: string) => `[${color}]${text}`,
} as Theme;

describe('SetupTab', () => {
  const config = P2pCouncilConfigSchema.parse({});

  for (const mux of ['rex', 'tmux'] as const) {
    test(`shows availability under ${mux}`, () => {
      const tab = new SetupTab(theme, { config, detectedMux: { mux, paneId: 'test-pane' }, defaults: {} });
      expect(tab.render(100)).toContain(`  [success]p2p_council: enabled (${mux})`);
    });
  }

  test('shows the terminal requirement, Pi-only harnesses, and default variants without a mux or config overrides', () => {
    const tab = new SetupTab(theme, { config, detectedMux: undefined, defaults: {} });
    const lines = tab.render(100);
    expect(lines).toContain('  [warning]p2p_council: disabled (requires tmux or rex terminal)');
    expect(lines).toContain('  Allowed harnesses: pi');
    expect(lines.slice(lines.indexOf('  [accent]Pi variants') + 1)).toEqual(['  default', '', '  [accent]Claude variants', '  default']);
  });

  test('shows configured harnesses and Pi and Claude variants with optional fields', () => {
    const tab = new SetupTab(miniVimTestTheme, {
      config: P2pCouncilConfigSchema.parse({
        externalHarnesses: ['claude'],
        variants: {
          pi: {
            fast: { provider: 'openai', modelId: 'gpt-fast', reasoning: 'low' },
            review: { provider: 'anthropic', modelId: 'claude-sonnet' },
          },
          claude: { deep: { model: 'opus', effort: 'high' }, lite: { effort: 'low' }, quick: { model: 'haiku' }, inherited: {} },
        },
      }),
      detectedMux: undefined,
      defaults: {
        pi: { provider: 'openai', modelId: 'gpt-default', reasoning: 'medium' },
        claude: { model: 'sonnet', effort: 'medium' },
      },
    });

    expect(tab.render(100)).toEqual([
      '  Agent-managed council setup',
      '  p2p_council: disabled (requires tmux or rex terminal)',
      '  Allowed harnesses: pi, claude',
      '',
      '  Pi variants',
      '  default: openai/gpt-default (reasoning: medium)',
      '  fast: openai/gpt-fast (reasoning: low)',
      '  review: anthropic/claude-sonnet',
      '',
      '  Claude variants',
      '  default · model: sonnet · effort: medium',
      '  deep · model: opus · effort: high',
      '  lite · effort: low',
      '  quick · model: haiku',
      '  inherited',
    ]);
  });

  test('shows partial defaults without adding missing fields', () => {
    const tab = new SetupTab(miniVimTestTheme, {
      config,
      detectedMux: undefined,
      defaults: { pi: { reasoning: 'high' }, claude: { effort: 'low' } },
    });
    expect(tab.render(100)).toContain('  default (reasoning: high)');
    expect(tab.render(100)).toContain('  default · effort: low');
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
});
