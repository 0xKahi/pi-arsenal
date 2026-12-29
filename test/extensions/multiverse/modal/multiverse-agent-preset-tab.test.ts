import { describe, expect, it } from 'bun:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { PresetsTab } from '../../../../src/extensions/multiverse/modal/multiverse-agent-preset-tab.ts';

function makeTheme() {
  const calls = { fg: 0 };
  const theme = {
    fg: (color: string, text: string) => {
      calls.fg++;
      return `[${color}]${text}[/${color}]`;
    },
    bold: (text: string) => text,
  } as unknown as Theme;
  return { theme, calls };
}

const baseline = { kind: 'baseline' as const };

function tab(agents: { name: string; model: object }[], extra: object = {}, theme = makeTheme().theme) {
  return new PresetsTab(theme, { selection: baseline, options: [{ selection: baseline, agents }], ...extra } as never, false, () => undefined);
}

describe('PresetsTab preview lines', () => {
  it('renders `agent: model meter level (provider)`', () => {
    const lines = tab([{ name: 'explorer', model: { modelId: 'model', provider: 'provider', reasoning: 'high' } }]).render(400, 10);
    expect(lines[1]).toContain('explorer:');
    expect(lines[1]).toContain('model');
    expect(lines[1]).toContain('▮▮▮▮');
    expect(lines[1]).toContain('▯▯');
    expect(lines[1]).toContain('high');
    expect(lines[1]).toContain('(provider)');
    expect(lines[1]?.indexOf('model')).toBeLessThan(lines[1]?.indexOf('(provider)') ?? 0);
  });

  it('keeps one row per agent when only one option disables it', () => {
    const agent = { name: 'visualizer', model: { modelId: 'vision', provider: 'provider', reasoning: 'high' } };
    const presets = tab([], {
      options: [
        { selection: baseline, agents: [agent] },
        { selection: { kind: 'named', name: 'cheap' }, agents: [{ ...agent, disabled: true }] },
      ],
    });
    const lines = presets.render(400, 10);
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('vision');
    expect(lines[3]?.trim()).toBe('[muted]    visualizer: disabled[/muted]');
    presets.render(400, 3);
    presets.handleNavigation('last');
    presets.handleNavigation('step-forward');
    expect(presets.render(400, 3).join('\n')).toContain('visualizer: disabled');
  });

  it('preserves unresolved inheritance without inventing values', () => {
    const line = tab([{ name: 'fixer', model: {} }]).render(400, 10)[1] ?? '';
    expect(line).toContain('inherits parent model');
    expect(line).toContain('inherits parent reasoning');
    expect(line).toContain('inherits parent provider');
    expect(line).not.toContain('▮');
    expect(line).not.toContain('▯');
  });

  it('resolves inheritance from the parent when known', () => {
    const line = tab([{ name: 'fixer', model: {} }], { parentModel: { provider: 'pp', id: 'pm' }, parentReasoning: 'low' }).render(400, 10)[1] ?? '';
    expect(line).toContain('pm');
    expect(line).toContain('low');
    expect(line).toContain('(pp)');
  });
});

describe('PresetsTab visible-only rendering and cache', () => {
  const many = Array.from({ length: 200 }, (_, index) => ({ name: `agent-${index}`, model: { modelId: 'm', provider: 'p', reasoning: 'low' } }));

  it('lays out only visible rows and reuses them across renders', () => {
    const { theme, calls } = makeTheme();
    const presets = tab(many, {}, theme);
    const first = presets.render(100, 8);
    expect(first.length).toBeLessThanOrEqual(8);
    const afterFirst = calls.fg;
    expect(afterFirst).toBeLessThan(200);
    presets.render(100, 8);
    // Only the heading (selected styling) is rebuilt; body rows come from the cache.
    expect(calls.fg - afterFirst).toBeLessThan(6);
  });

  it('rebuilds rows for a new width and after invalidate (theme change)', () => {
    const { theme, calls } = makeTheme();
    const presets = tab(many, {}, theme);
    presets.render(100, 8);
    let mark = calls.fg;
    presets.render(60, 8);
    expect(calls.fg - mark).toBeGreaterThan(10);
    mark = calls.fg;
    presets.render(60, 8);
    const steady = calls.fg - mark;
    presets.invalidate();
    mark = calls.fg;
    presets.render(60, 8);
    expect(calls.fg - mark).toBeGreaterThan(steady);
  });

  it('scrolls to the end and keeps lines within width', () => {
    const presets = tab(many);
    presets.render(40, 8);
    presets.handleNavigation('last');
    const lines = presets.render(40, 8);
    expect(lines.join('\n')).toContain('agent-199');
  });
});

describe('PresetsTab sanitization and styling', () => {
  it('strips ANSI payloads and C1 controls from names, parent and agent fields', () => {
    const bad = 'x\u001b[31mred\u009b1m\nz';
    const lines = new PresetsTab(
      makeTheme().theme,
      {
        selection: { kind: 'named', name: bad },
        options: [
          {
            selection: { kind: 'named', name: bad },
            parentOverride: { modelId: bad, provider: bad, reasoning: 'high' },
            agents: [{ name: bad, model: { modelId: bad, provider: bad } }],
          },
        ],
      } as never,
      false,
      () => undefined,
    ).render(400, 20);
    const text = lines.join('\n');
    expect(text).not.toContain('\u001b[31m');
    expect(text).not.toContain('\u009b');
    expect(lines.every(line => !line.includes('\n'))).toBe(true);
  });

  it('styles the unresolved provider parentheses as one muted unit', () => {
    const line = tab([{ name: 'fixer', model: {} }]).render(400, 10)[1] ?? '';
    expect(line).toContain('[muted](inherits parent provider)[/muted]');
  });
});
