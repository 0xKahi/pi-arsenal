import type { ThemeColor } from '@earendil-works/pi-coding-agent';
import type { MeterTheme } from '../../../libs/format/context-meter.ts';
import { THINKING_METER_EMPTY, THINKING_METER_FILLED, THINKING_METER_SEGMENTS } from '../constants.ts';
import { sanitizeSingleLine } from './text.ts';

export {
  type ContextMeterInput,
  contextFilledSegments,
  contextPercent,
  contextPressureColor,
  renderContextMeter,
} from '../../../libs/format/context-meter.ts';

/** Minimal structural theme so meters render in tests without a full Theme. */
export type UiTheme = MeterTheme;

/** Thinking levels in order; index is the filled-segment count. */
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type MeterThinkingLevel = (typeof THINKING_LEVELS)[number];

const THINKING_COLORS: Record<MeterThinkingLevel, ThemeColor> = {
  off: 'thinkingOff',
  minimal: 'thinkingMinimal',
  low: 'thinkingLow',
  medium: 'thinkingMedium',
  high: 'thinkingHigh',
  xhigh: 'thinkingXhigh',
  max: 'thinkingMax',
};

/** Filled segments for a level (0 for off); undefined for unknown levels. */
export function thinkingFilledSegments(level: string | undefined): number | undefined {
  const index = THINKING_LEVELS.indexOf(level as MeterThinkingLevel);
  return index < 0 ? undefined : Math.min(index, THINKING_METER_SEGMENTS);
}

export interface ThinkingMeterInput {
  model?: string;
  level?: string;
  provider?: string;
}

/**
 * `model ▮▮▮▯▯▯ medium (provider)`. Filled segments use the level's theme color, falling
 * back to dim when the theme lacks it (Theme.fg throws on unknown keys). Unknown levels
 * omit the meter; absent parts are omitted; returns '' when nothing is known.
 */
export function renderThinkingMeter(input: ThinkingMeterInput, theme: UiTheme): string {
  const parts: string[] = [];
  if (input.model) parts.push(theme.fg('dim', sanitizeSingleLine(input.model)));
  const filled = thinkingFilledSegments(input.level);
  if (filled !== undefined && input.level) {
    const color = THINKING_COLORS[input.level as MeterThinkingLevel];
    let bar = '';
    if (filled > 0) bar += safeFg(theme, color, THINKING_METER_FILLED.repeat(filled));
    if (filled < THINKING_METER_SEGMENTS) bar += theme.fg('dim', THINKING_METER_EMPTY.repeat(THINKING_METER_SEGMENTS - filled));
    parts.push(bar, theme.fg('dim', input.level));
  } else if (input.level) {
    parts.push(theme.fg('dim', sanitizeSingleLine(input.level)));
  }
  if (input.provider) parts.push(theme.fg('muted', `(${sanitizeSingleLine(input.provider)})`));
  return parts.join(' ');
}

function safeFg(theme: UiTheme, color: ThemeColor, text: string): string {
  try {
    return theme.fg(color, text);
  } catch {
    return theme.fg('dim', text);
  }
}
