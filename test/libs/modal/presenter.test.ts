import { describe, expect, test } from 'bun:test';
import type { ExtensionUIContext, KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { type ModalComponentFactory, type ModalFrame, presentModal } from '../../../src/libs/modal';

function makeUI() {
  const optionsSeen: Parameters<ExtensionUIContext['custom']>[1][] = [];
  const custom: ExtensionUIContext['custom'] = (factory, options) => {
    optionsSeen.push(options);
    return new Promise(resolve => {
      factory({} as TUI, {} as Theme, {} as KeybindingsManager, resolve);
    });
  };
  return { ui: { custom } as ExtensionUIContext, optionsSeen };
}

const factory: ModalComponentFactory<ModalFrame> = (_tui, _theme, _keybindings, done, frame) => {
  done(frame);
  return { render: () => [], invalidate: () => {} };
};

const blocked = { kind: 'question', message: 'Waiting for answers' } as const;
const overlayOptions = { overlay: true, overlayOptions: { anchor: 'center', width: '85%', margin: 1 } } as const;

describe('presentModal', () => {
  test('forwards blocked status for inline dialogs', async () => {
    const { ui, optionsSeen } = makeUI();
    expect(await presentModal(ui, 'inline', factory, { blocked })).toBe('inline');
    expect(optionsSeen).toEqual([{ blocked }]);
  });

  test('merges blocked status with overlay options', async () => {
    const { ui, optionsSeen } = makeUI();
    expect(await presentModal(ui, 'overlay', factory, { blocked })).toBe('bordered');
    expect(optionsSeen).toEqual([{ ...overlayOptions, blocked }]);
  });

  test('passes undefined options for inline dialogs without blocked status', async () => {
    const { ui, optionsSeen } = makeUI();
    await presentModal(ui, 'inline', factory);
    await presentModal(ui, 'inline', factory, {});
    expect(optionsSeen).toEqual([undefined, undefined]);
  });

  test('preserves overlay options without adding a blocked field when omitted', async () => {
    const { ui, optionsSeen } = makeUI();
    await presentModal(ui, 'overlay', factory);
    await presentModal(ui, 'overlay', factory, {});
    expect(optionsSeen).toEqual([overlayOptions, overlayOptions]);
    for (const options of optionsSeen) expect(options).not.toHaveProperty('blocked');
  });
});
