import type { ThemeColor } from '@earendil-works/pi-coding-agent';
import {
  CONTEXT_ERROR_PERCENT,
  CONTEXT_LABEL,
  CONTEXT_METER_EMPTY,
  CONTEXT_METER_FILLED,
  CONTEXT_METER_SEGMENTS,
  CONTEXT_WARNING_PERCENT,
  THINKING_METER_EMPTY,
  THINKING_METER_FILLED,
  THINKING_METER_SEGMENTS,
  UNKNOWN_VALUE,
} from '../constants.ts';
import { formatCompactTokens, formatPercent, sanitizeSingleLine } from './text.ts';

/** Minimal structural theme so meters render in tests without a full Theme. */
export interface UiTheme {
  fg: (color: ThemeColor, text: string) => string;
}

/** Percent and window may each be unknown (undefined/null/NaN). */
export interface ContextMeterInput {
  percent?: number | null;
  window?: number | null;
}

/** Percent of window used; undefined when either is unknown or the window is not positive. */
export function contextPercent(tokens: number | null | undefined, window: number | null | undefined): number | undefined {
  if (typeof tokens !== 'number' || typeof window !== 'number' || !Number.isFinite(tokens) || !(window > 0) || tokens < 0) return undefined;
  return (tokens / window) * 100;
}

/** 0 for p<=0, otherwise at least 1 and at most CONTEXT_METER_SEGMENTS. */
export function contextFilledSegments(percent: number): number {
  if (!(percent > 0)) return 0;
  return Math.min(CONTEXT_METER_SEGMENTS, Math.max(1, Math.round((percent / 100) * CONTEXT_METER_SEGMENTS)));
}

/** Pressure color from the raw percentage. */
export function contextPressureColor(percent: number): ThemeColor {
  if (percent > CONTEXT_ERROR_PERCENT) return 'error';
  if (percent > CONTEXT_WARNING_PERCENT) return 'warning';
  return 'success';
}

/** `ctx ▰▰▱▱▱▱▱▱ 25% (500k)`; `ctx ?` when unknown. Only filled segments carry pressure color. */
export function renderContextMeter(input: ContextMeterInput | undefined, theme: UiTheme): string {
  const { percent, window } = input ?? {};
  const label = theme.fg('dim', CONTEXT_LABEL);
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || typeof window !== 'number' || !(window > 0)) {
    return `${label} ${theme.fg('dim', UNKNOWN_VALUE)}`;
  }
  const filled = contextFilledSegments(percent);
  const bar =
    (filled > 0 ? theme.fg(contextPressureColor(percent), CONTEXT_METER_FILLED.repeat(filled)) : '') +
    (filled < CONTEXT_METER_SEGMENTS ? theme.fg('dim', CONTEXT_METER_EMPTY.repeat(CONTEXT_METER_SEGMENTS - filled)) : '');
  return `${label} ${bar} ${theme.fg('dim', `${formatPercent(percent)}%`)} ${theme.fg('muted', `(${formatCompactTokens(window)})`)}`;
}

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
