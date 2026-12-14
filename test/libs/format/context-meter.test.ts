import { describe, expect, it } from 'bun:test';
import type { ThemeColor } from '@earendil-works/pi-coding-agent';
import { renderContextMeter } from '../../../src/libs/format/context-meter.ts';

const theme = { fg: (tone: ThemeColor, text: string) => `<${tone}>${text}</${tone}>` };

describe('shared context meter', () => {
  it('defaults the percentage to dim', () => {
    expect(renderContextMeter({ percent: 25, window: 500_000 }, theme)).toContain('<dim>25%</dim>');
  });

  it('lets callers style only the formatted percentage', () => {
    const out = renderContextMeter({ percent: 25, window: 500_000 }, theme, { formatPercentText: text => `[${text}]` });
    expect(out).toBe('<dim>ctx</dim> <warning>▰▰</warning><dim>▱▱▱▱▱▱</dim> [25%] <muted>(500k)</muted>');
  });
});
