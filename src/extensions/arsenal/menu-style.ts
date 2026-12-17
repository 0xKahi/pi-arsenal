import type { Theme } from '@earendil-works/pi-coding-agent';
import { BODY_INDENT, fitLine, wrapDescriptionLines } from '../../libs/modal';

export function renderMenuTitle(theme: Theme, title: string, width: number): string {
  return fitLine(`${BODY_INDENT}${theme.fg('accent', theme.bold(title))}`, width);
}

export function menuCursor(theme: Theme, selected: boolean): string {
  return selected ? theme.fg('accent', '→ ') : BODY_INDENT;
}

export function renderMenuRow(theme: Theme, label: string, description: string, selected: boolean, nameWidth: number, prefix = ''): string {
  const padding = ' '.repeat(Math.max(0, nameWidth - label.length));
  const number = prefix === '' ? '' : `${theme.fg('mdHeading', prefix)} `;
  if (!selected) return `${menuCursor(theme, selected)}${number}${label}${padding}${theme.fg('muted', description)}`;
  const accent = (text: string) => theme.fg('accent', theme.bold(text));
  return `${menuCursor(theme, selected)}${number}${accent(label)}${padding}${accent(description)}`;
}

export function renderMenuHint(theme: Theme, confirm: 'manage' | 'select', cancel: 'close' | 'back', width: number): string {
  const hint = (key: string, label: string) => `${theme.fg('dim', key)} ${theme.fg('muted', label)}`;
  return fitLine(`${BODY_INDENT}${hint('enter', confirm)}${theme.fg('dim', ' • ')}${hint('esc', cancel)}`, width);
}

export function renderMenuErrors(theme: Theme, errors: Iterable<string>, width: number): string[] {
  return Array.from(errors).flatMap(error => wrapDescriptionLines(theme, error.replace(/[\r\n]+/g, ' '), 'error', width));
}
