import type { Theme } from '@earendil-works/pi-coding-agent';
import type { QuestionStatus } from '../types';

type ThemeColor = Parameters<Theme['fg']>[0];

/** Nerd Font glyphs used by the form, Review tab, and transcript. */
export const ASK_ICONS = {
  optionNote: '\uf420',
  skipped: '\uf517',
} as const;

const STATUS_STYLE: Record<QuestionStatus, { icon: string; color: ThemeColor }> = {
  answered: { icon: '✓', color: 'success' },
  deferred: { icon: '⏸', color: 'mdHeading' },
  skipped: { icon: ASK_ICONS.skipped, color: 'warning' },
  needs_clarification: { icon: '?', color: 'accent' },
};

/** `<icon> <label>: <choice>` with the icon, label, and colon in the status color. */
export function statusLine(theme: Theme, status: QuestionStatus, label: string, choice: string): string {
  const { icon, color } = STATUS_STYLE[status];
  return `${theme.fg(color, `${icon} ${label}:`)} ${choice}`;
}

/** Indented `<header>: <text>` sub-row (notes, option notes) with the header and colon in `mdListBullet`. */
export function subLine(theme: Theme, header: string, text: string, indent = '  '): string {
  return `${indent}${theme.fg('mdListBullet', `${header}:`)} ${text}`;
}
