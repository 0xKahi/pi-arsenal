import { expect, test } from 'bun:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { renderTabStrip } from '../../../src/libs/modal';

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as Theme;

test('tabs retain default formatting and optionally bracket complete labels', () => {
  const labels = ['Switch Agents', 'Details'];
  expect(renderTabStrip(theme, labels, 0, 80)).toBe('Switch Agents  Details');
  expect(renderTabStrip(theme, labels, 0, 80, { bracketTabs: false })).toBe('Switch Agents  Details');
  expect(renderTabStrip(theme, labels, 0, 80, { bracketTabs: true })).toBe('[Switch Agents]  [Details]');
});

test('narrow tab strips truncate safely with and without brackets', () => {
  for (const bracketTabs of [false, true]) {
    for (const width of [1, 3, 8, 20]) {
      const line = renderTabStrip(theme, ['First long tab', 'Switch Agents', 'Last tab'], 1, width, { bracketTabs });
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      expect(line.length).toBeGreaterThan(0);
    }
  }
});
