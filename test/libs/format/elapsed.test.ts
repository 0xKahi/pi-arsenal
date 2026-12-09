import { expect, test } from 'bun:test';
import { formatElapsed } from '../../../src/libs/format/elapsed.ts';

test('formats elapsed milliseconds as seconds or minutes and seconds', () => {
  expect(formatElapsed(-1)).toBe('0.0s');
  expect(formatElapsed(400)).toBe('0.4s');
  expect(formatElapsed(1_200)).toBe('1.2s');
  expect(formatElapsed(12_000)).toBe('12.0s');
  expect(formatElapsed(59_949)).toBe('59.9s');
  expect(formatElapsed(59_950)).toBe('1m00s');
  expect(formatElapsed(60_000)).toBe('1m00s');
  expect(formatElapsed(65_900)).toBe('1m05s');
});
