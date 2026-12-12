import { describe, expect, it } from 'bun:test';
import type { ThemeColor } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import {
  contextFilledSegments,
  contextPercent,
  formatError,
  formatPercent,
  formatSkillsLine,
  renderContextMeter,
  renderThinkingMeter,
  sanitizeSingleLine,
  sanitizeTerminalText,
  THINKING_LEVELS,
} from '../../../../src/extensions/multiverse/ui/index.ts';

const theme = { fg: (tone: ThemeColor, text: string) => `<${tone}>${text}</${tone}>` };

describe('context meter', () => {
  it('renders typical occupancy', () => {
    expect(renderContextMeter({ percent: 25, window: 500_000 }, theme)).toBe(
      '<dim>ctx</dim> <warning>▰▰</warning><dim>▱▱▱▱▱▱</dim> <dim>25%</dim> <muted>(500k)</muted>',
    );
  });
  it('fills at least one segment for tiny usage', () => {
    expect(contextFilledSegments(0.4)).toBe(1);
    expect(contextFilledSegments(0)).toBe(0);
    expect(contextFilledSegments(150)).toBe(8);
    expect(renderContextMeter({ percent: 0.4, window: 1000 }, theme)).toContain('<dim>0.4%</dim>');
  });
  it('strips .0 and formats window', () => {
    expect(formatPercent(25)).toBe('25');
    expect(formatPercent(12.54)).toBe('12.5');
    const out = renderContextMeter({ percent: contextPercent(250_000, 1_000_000), window: 1_000_000 }, theme);
    expect(out).toContain('25%');
    expect(out).toContain('(1.0M)');
  });
  it('colors by raw percent', () => {
    const color = (percent: number) => /<(\w+)>▰/.exec(renderContextMeter({ percent, window: 1000 }, theme))?.[1];
    expect([20, 20.04, 50, 50.4].map(color)).toEqual(['success', 'warning', 'warning', 'error']);
  });
  it('colors only filled segments', () => {
    const out = renderContextMeter({ percent: 90, window: 1000 }, theme);
    expect(out).toContain('<error>▰▰▰▰▰▰▰</error><dim>▱</dim> <dim>90%</dim>');
    expect(out.startsWith('<dim>ctx</dim>')).toBe(true);
  });
  it('shows ? when unknown', () => {
    for (const input of [undefined, {}, { percent: 5 }, { window: 1000 }, { percent: null, window: null }]) {
      expect(renderContextMeter(input, theme)).toBe('<dim>ctx</dim> <dim>?</dim>');
    }
    expect(contextPercent(undefined, 100)).toBeUndefined();
  });
});

describe('thinking meter', () => {
  it('renders medium', () => {
    expect(renderThinkingMeter({ model: 'gpt-6.1-sol', level: 'medium', provider: 'openai-codex' }, theme)).toBe(
      '<dim>gpt-6.1-sol</dim> <thinkingMedium>▮▮▮</thinkingMedium><dim>▯▯▯</dim> <dim>medium</dim> <muted>(openai-codex)</muted>',
    );
  });
  it('maps levels 0-6 to theme keys', () => {
    THINKING_LEVELS.forEach((level, index) => {
      const out = renderThinkingMeter({ level }, theme);
      expect(out.split('▮').length - 1).toBe(index);
      if (index > 0) expect(out).toContain(`<thinking${level[0]?.toUpperCase()}${level.slice(1)}>`);
    });
    expect(renderThinkingMeter({ level: 'max' }, theme)).toContain('<thinkingMax>▮▮▮▮▮▮</thinkingMax>');
  });
  it('falls back to dim when the theme lacks the color', () => {
    const missing = {
      fg: (tone: ThemeColor, text: string) => {
        if (tone === 'thinkingMax') throw new Error('unknown');
        return `<${tone}>${text}</${tone}>`;
      },
    };
    expect(renderThinkingMeter({ level: 'max' }, missing)).toContain('<dim>▮▮▮▮▮▮</dim>');
  });
  it('is safe to truncate to width', () => {
    const real = { fg: (_: ThemeColor, text: string) => `\x1b[31m${text}\x1b[39m` };
    const out = renderThinkingMeter({ model: 'gpt-6.1-sol', level: 'high', provider: 'openai-codex' }, real);
    expect(visibleWidth(truncateToWidth(out, 12, ''))).toBeLessThanOrEqual(12);
  });
});

describe('text helpers', () => {
  it('sanitizes control characters and ANSI', () => {
    expect(sanitizeTerminalText('a\x1b[31mb\x07c\x00d\ne')).toBe('ab c d\ne');
  });
  it('formats errors', () => {
    expect(formatError(new Error('boom'))).toBe('boom');
    expect(formatError('x')).toBe('x');
    expect(formatError(undefined)).toBe('Unknown error');
    expect(formatError(new Error(''))).toBe('Error');
    expect(formatError({ message: 'obj' })).toBe('obj');
    expect(formatError({ error: { message: 'nested', secret: 'token-123' }, body: 'raw' })).toBe('nested');
    expect(formatError({ status: 500, body: 'raw-payload', token: 'abc' })).toBe('Unknown error');
    expect(formatError({ error: { code: 1, detail: 'raw' } })).toBe('Unknown error');
  });
  it('formats nested, stack, and control-char errors as one line', () => {
    const outer = new Error('outer\n    at foo (file.ts:1:1)', { cause: new Error('inner\x1b[31m red\x07') });
    expect(formatError(outer)).toBe('outer: inner red');
    expect(formatError(new AggregateError([new Error('a'), new Error('b')], 'many'))).toBe('many: a; b');
    expect(formatError(new Error('x', { cause: new Error('x') }))).toBe('x');
    const loop = new Error('loop');
    loop.cause = loop;
    expect(formatError(loop)).toBe('loop');
    expect(formatError(new Error('a\n\n  b\tc'))).toBe('a b c');
    expect(formatError(new Error('z'.repeat(2000))).length).toBe(500);
  });
  it('sanitizes single line', () => {
    expect(sanitizeSingleLine('a\nb\tc')).toBe('a b c');
    expect(sanitizeTerminalText('\x1b]8;;http://x\x07link\x1b]8;;\x07')).toBe('link');
    const clean = 'plain text';
    expect(sanitizeTerminalText(clean)).toBe(clean);
  });
  it('formats skills line', () => {
    expect(formatSkillsLine([], theme)).toBeUndefined();
    expect(formatSkillsLine(['a', 'b\nc'], theme)).toBe(
      '<toolDiffAdded>+</toolDiffAdded><muted> skills</muted><dim> · </dim><muted>[a, b c]</muted>',
    );
  });
});
