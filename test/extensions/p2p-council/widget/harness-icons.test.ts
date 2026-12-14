import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import * as tui from '@earendil-works/pi-tui';
import { HarnessIcons } from '../../../../src/extensions/p2p-council/widget/harness-icons';

const image = 'aW1hZ2U=';
let previous: ReturnType<typeof tui.getCapabilities>;

beforeEach(() => {
  previous = tui.getCapabilities();
  tui.setCapabilities({ ...previous, images: 'kitty' });
  HarnessIcons.reset();
});
afterEach(() => {
  tui.setCapabilities(previous);
  tui.resetCapabilitiesCache();
  HarnessIcons.reset();
});

const shown = (...entries: [string, number, ('pi' | 'claude')?][]) =>
  new Map(entries.map(([name, row, harness]) => [name, { harness: harness ?? ('pi' as const), row }]));
const loaderOf = () => mock(async () => ({ default: image }));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('does not load or report ready without Kitty support', async () => {
  tui.setCapabilities({ ...previous, images: null });
  const loader = loaderOf();
  const icons = new HarnessIcons(loader);
  icons.request(['pi'], () => {});
  await settle();
  expect(loader).not.toHaveBeenCalled();
  expect(icons.ready('pi')).toBe(false);
});

test('shares one in-flight load across widgets and notifies each live widget', async () => {
  const loader = loaderOf();
  const [a, b] = [new HarnessIcons(loader), new HarnessIcons(loader)];
  const loadedA = mock(() => {});
  const loadedB = mock(() => {});
  a.request(['pi', 'pi'], loadedA);
  a.request(['pi'], loadedA);
  b.request(['pi'], loadedB);
  expect(loader).toHaveBeenCalledTimes(1);
  await settle();
  expect([loadedA.mock.calls.length, loadedB.mock.calls.length]).toEqual([1, 1]);
  expect(a.ready('pi')).toBe(true);
  expect(a.ready('claude')).toBe(false);
  a.request(['pi'], loadedA);
  expect(loader).toHaveBeenCalledTimes(1);
});

test('remembers a failed load per widget and does not retry from render', async () => {
  const loader = mock(async () => {
    throw new Error('boom');
  });
  const icons = new HarnessIcons(loader);
  const loaded = mock(() => {});
  icons.request(['gemini'], loaded);
  await settle();
  icons.request(['gemini'], loaded);
  await settle();
  expect(loader).toHaveBeenCalledTimes(1);
  expect(loaded).not.toHaveBeenCalled();
  expect(icons.ready('gemini')).toBe(false);
  // Another widget may try again; the shared in-flight entry was cleared on settlement.
  new HarnessIcons(loader).request(['gemini'], loaded);
  expect(loader).toHaveBeenCalledTimes(2);
});

test('late completion after dispose neither notifies nor restores icons', async () => {
  const loader = loaderOf();
  const icons = new HarnessIcons(loader);
  const loaded = mock(() => {});
  icons.request(['claude'], loaded);
  icons.dispose(() => {});
  await settle();
  expect(loaded).not.toHaveBeenCalled();
  expect(icons.ready('claude')).toBe(false);
});

test('gives each member its own stable image ID and emits deletion once', async () => {
  const icons = new HarnessIcons(loaderOf());
  icons.request(['pi'], () => {});
  await settle();
  const idOf = (placement: string) => /,i=(\d+)[,;]/.exec(placement)?.[1];
  const first = icons.place('a', 'pi');
  const second = icons.place('b', 'pi');
  expect(idOf(first)).not.toBe(idOf(second));
  expect(icons.place('a', 'pi')).toBe(first);
  expect(first.endsWith('\x1b[2C')).toBe(true);

  expect(icons.reconcile(shown(['a', 0]), false)).toContain(`i=${idOf(second)}`);
  expect(icons.reconcile(shown(['a', 0]), false)).toBe('');
  // Showing b again re-arms its deletion; pruning forgets slots that are absent.
  icons.reconcile(shown(['a', 0], ['b', 1]), false);
  expect(icons.reconcile(shown(['a', 0]), true)).toContain(`i=${idOf(second)}`);
  expect(icons.place('b', 'pi')).not.toBe(second);
});

test('deletes a moved icon once and keeps its stable ID', async () => {
  const icons = new HarnessIcons(loaderOf());
  icons.request(['pi'], () => {});
  await settle();
  const placement = icons.place('a', 'pi');
  expect(icons.reconcile(shown(['a', 1]), false)).toBe('');
  expect(icons.reconcile(shown(['a', 2]), false)).toMatch(/a=d/);
  expect(icons.reconcile(shown(['a', 2]), false)).toBe('');
  expect(icons.place('a', 'pi')).toBe(placement);
  // After the move the slot is armed again for its eventual removal.
  expect(icons.reconcile(shown(), false)).toMatch(/a=d/);
  expect(icons.reconcile(shown(), false)).toBe('');
});

test('a same-name harness change retires the old image with one deletion and a new ID', async () => {
  const icons = new HarnessIcons(loaderOf());
  icons.request(['pi', 'claude'], () => {});
  await settle();
  const idOf = (placement: string) => /,i=(\d+)[,;]/.exec(placement)?.[1];
  const before = icons.place('a', 'pi');
  icons.reconcile(shown(['a', 0]), false);
  const after = icons.place('a', 'claude');
  expect(idOf(after)).not.toBe(idOf(before));
  const deletion = icons.reconcile(shown(['a', 0, 'claude']), false);
  expect(deletion).toContain(`i=${idOf(before)}`);
  expect(deletion.match(/a=d/g)).toHaveLength(1);
  expect(icons.reconcile(shown(['a', 0, 'claude']), false)).toBe('');
});

test('dispose writes pending deletions once', async () => {
  const icons = new HarnessIcons(loaderOf());
  icons.request(['pi'], () => {});
  await settle();
  icons.place('a', 'pi');
  const write = mock((_data: string) => {});
  icons.dispose(write);
  icons.dispose(write);
  expect(write).toHaveBeenCalledTimes(1);
});
