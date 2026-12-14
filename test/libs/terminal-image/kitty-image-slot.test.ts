import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import * as tui from '@earendil-works/pi-tui';
import { ICON_COLUMNS, ICON_ROWS, KittyImageSlot } from '../../../src/libs/terminal-image';

const image = 'aW1hZ2U=';
const ESC = '\x1b';
let previous: ReturnType<typeof tui.getCapabilities>;

beforeEach(() => {
  previous = tui.getCapabilities();
});
afterEach(() => {
  tui.setCapabilities(previous);
});

const idOf = (placement: string) => Number(/,i=(\d+)[,;]/.exec(placement)?.[1]);

test('supports only Kitty graphics', () => {
  const slot = new KittyImageSlot();
  tui.setCapabilities({ ...previous, images: 'kitty' });
  expect(slot.supported()).toBe(true);
  tui.setCapabilities({ ...previous, images: 'iterm2' });
  expect(slot.supported()).toBe(false);
  tui.setCapabilities({ ...previous, images: null });
  expect(slot.supported()).toBe(false);
});

test('places an explicit 2x1 image and advances two columns without spaces', () => {
  const placement = new KittyImageSlot().place(image);
  expect([ICON_COLUMNS, ICON_ROWS]).toEqual([2, 1]);
  expect(placement).toContain('a=T');
  expect(placement).toContain('c=2');
  expect(placement).toContain('r=1');
  expect(placement).toContain('C=1');
  expect(placement.endsWith(`${ESC}\\${ESC}[2C`)).toBe(true);
  expect(placement).not.toContain(' ');
});

test('distinct slots get distinct stable IDs, including for the same asset', () => {
  const a = new KittyImageSlot();
  const b = new KittyImageSlot();
  const idA = idOf(a.place(image));
  expect(idOf(b.place(image))).not.toBe(idA);
  expect(idOf(a.place(image))).toBe(idA);
});

test('memoizes encodeKitty per slot and asset', () => {
  const encode = spyOn(tui, 'encodeKitty');
  try {
    const slot = new KittyImageSlot();
    const first = slot.place(image);
    expect(slot.place(image)).toBe(first);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(slot.place('b3RoZXI=')).not.toBe(first);
    expect(encode).toHaveBeenCalledTimes(2);
  } finally {
    encode.mockRestore();
  }
});

test('clearInline emits the deletion once per placement cycle', () => {
  const slot = new KittyImageSlot();
  expect(slot.clearInline()).toBe('');
  const id = idOf(slot.place(image));
  expect(slot.clearInline()).toBe(tui.deleteKittyImage(id));
  expect(slot.clearInline()).toBe('');
  slot.place(image);
  expect(slot.clearInline()).toBe(tui.deleteKittyImage(id));
});

test('dispose writes only a pending deletion, once', () => {
  const slot = new KittyImageSlot();
  const write = mock((_data: string) => {});
  slot.dispose(write);
  expect(write).not.toHaveBeenCalled();
  const id = idOf(slot.place(image));
  slot.dispose(write);
  slot.dispose(write);
  expect(write.mock.calls).toEqual([[tui.deleteKittyImage(id)]]);
});
