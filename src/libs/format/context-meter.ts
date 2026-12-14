import type { ThemeColor } from '@earendil-works/pi-coding-agent';
import { formatTokens } from './tokens.ts';

export const CONTEXT_METER_SEGMENTS = 8;
/** Context pressure thresholds on the raw percentage: <= warn is success, <= error is warning, above is error. */
export const CONTEXT_WARNING_PERCENT = 20;
export const CONTEXT_ERROR_PERCENT = 50;
export const CONTEXT_METER_FILLED = '▰';
export const CONTEXT_METER_EMPTY = '▱';
export const CONTEXT_LABEL = 'ctx';
export const UNKNOWN_VALUE = '?';

/** Minimal structural theme so meters render in tests without a full Theme. */
export interface MeterTheme {
  fg: (color: ThemeColor, text: string) => string;
}

/** Percent and window may each be unknown (undefined/null/NaN). */
export interface ContextMeterInput {
  percent?: number | null;
  window?: number | null;
}

export interface ContextMeterOptions {
  /** Styles the already formatted percentage text (e.g. `25%`); defaults to dim. */
  formatPercentText?: (text: string) => string;
}

/** Compact token count: `999`, `1.5k`, `500k`, `1.0M`. */
export function formatCompactTokens(count: number): string {
  return formatTokens(count);
}

/** One decimal, trailing `.0` removed: `25`, `0.4`, `12.5`. */
export function formatPercent(percent: number): string {
  return percent.toFixed(1).replace(/\.0$/, '');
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

/** True when both percent and window are usable. */
export function isKnownContext(input: ContextMeterInput | undefined): input is { percent: number; window: number } {
  const { percent, window } = input ?? {};
  return typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && typeof window === 'number' && window > 0;
}

/** Eight-segment bar; only filled segments carry pressure color. */
export function renderContextBar(percent: number, theme: MeterTheme): string {
  const filled = contextFilledSegments(percent);
  return (
    (filled > 0 ? theme.fg(contextPressureColor(percent), CONTEXT_METER_FILLED.repeat(filled)) : '') +
    (filled < CONTEXT_METER_SEGMENTS ? theme.fg('dim', CONTEXT_METER_EMPTY.repeat(CONTEXT_METER_SEGMENTS - filled)) : '')
  );
}

/** `ctx ▰▰▱▱▱▱▱▱ 25% (500k)`; `ctx ?` when unknown. Only filled segments carry pressure color. */
export function renderContextMeter(input: ContextMeterInput | undefined, theme: MeterTheme, options: ContextMeterOptions = {}): string {
  const label = theme.fg('dim', CONTEXT_LABEL);
  if (!isKnownContext(input)) return `${label} ${theme.fg('dim', UNKNOWN_VALUE)}`;
  const { percent, window } = input;
  const text = `${formatPercent(percent)}%`;
  const styled = options.formatPercentText ? options.formatPercentText(text) : theme.fg('dim', text);
  return `${label} ${renderContextBar(percent, theme)} ${styled} ${theme.fg('muted', `(${formatCompactTokens(window)})`)}`;
}
