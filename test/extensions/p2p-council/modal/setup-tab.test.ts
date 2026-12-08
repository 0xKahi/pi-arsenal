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

  test('shows the terminal requirement, Pi-only harnesses, and default variants without a mux or config overrides', () => {
    const tab = new SetupTab(theme, { config, detectedMux: undefined, defaults: {} });
    const lines = tab.render(100);
    expect(lines).toContain('  [warning]p2p_council: disabled (requires tmux or rex terminal)');
    expect(lines).toContain('  Allowed harnesses: pi');
    expect(lines.slice(lines.indexOf('  [accent]Pi variants') + 1)).toEqual([
      '  default',
      '',
      '  [accent]Claude variants',
      '  default',
      '',
      '  [accent]Gemini variants',
      '  default',
    ]);
  });

  for (const mux of ['rex', 'tmux', undefined] as const) {
    test(`shows configured harnesses and variants ${mux ? `under ${mux}` : 'without a mux'}`, () => {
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
        detectedMux: mux ? { mux, paneId: 'test-pane' } : undefined,
        defaults: {
          pi: { provider: 'openai', modelId: 'gpt-default', reasoning: 'medium' },
          claude: { model: 'sonnet', effort: 'medium' },
          gemini: { model: 'gemini-default', effort: 'medium' },
        },
      });

      expect(tab.render(100)).toEqual([
        '  [accent]Agent-managed council setup',
        mux ? `  [success]p2p_council: enabled (${mux})` : '  [warning]p2p_council: disabled (requires tmux or rex terminal)',
        '  Allowed harnesses: pi, claude, gemini',
        '',
        '  [accent]Pi variants',
        '  default: openai/gpt-default (reasoning: medium)',
        '  fast: openai/gpt-fast (reasoning: low)',
        '  review: anthropic/claude-sonnet',
        '',
        '  [accent]Claude variants',
        '  default · model: sonnet · effort: medium',
        '  deep · model: opus · effort: high',
        '  lite · effort: low',
        '  quick · model: haiku',
        '  inherited',
        '',
        '  [accent]Gemini variants',
        '  default · model: gemini-default · effort: medium',
        '  deep · model: gemini-pro · effort: high',
        '  lite · effort: low',
        '  quick · model: gemini-flash',
        '  inherited',
      ]);
    });
  }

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
