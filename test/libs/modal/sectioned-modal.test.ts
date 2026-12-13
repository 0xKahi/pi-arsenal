import { expect, test } from 'bun:test';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { ModalDialog, SectionedModal, VimNavigationScheme } from '../../../src/libs/modal';

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as Theme;
const tui = { terminal: { rows: 30 }, requestRender: () => {} } as unknown as TUI;
const keys = { matches: () => false } as unknown as KeybindingsManager;

function fixture(frame: 'inline' | 'bordered' = 'inline') {
  const inputs: string[] = [];
  const activations: number[] = [];
  let disposed = 0;
  const dialogs = [0, 1].map(section => new ModalDialog(tui, theme, keys, {
    frame: 'none',
    navigation: new VimNavigationScheme(),
    tabs: [0, 1].map(tab => ({
      label: `Tab ${section}.${tab}`,
      render: () => ['body'],
      handleInput: (data: string) => { inputs.push(data); },
      handleNavigation: () => {},
      hints: () => [],
      attach: (context: import('../../../src/libs/modal').ModalTabContext) => context.pushLayer({
        render: () => ['layer'], handleInput: (data: string) => { inputs.push(data); },
        handleNavigation: () => {}, hints: () => [], dispose: () => { disposed++; },
      }),
    })),
    cancelValue: undefined,
    onComplete: () => {},
  }));
  const modal = new SectionedModal(tui, theme, {
    frame,
    sections: dialogs.map((dialog, index) => ({ label: `Section ${index}`, dialog, onActivate: () => { activations.push(index); } })),
  });
  return { modal, dialogs, inputs, activations, disposed: () => disposed };
}

test('section shortcuts wrap, preserve tabs, lazily activate, and pass Backspace through', () => {
  const { modal, dialogs, inputs, activations } = fixture();
  expect(activations).toEqual([0]);
  modal.focused = true;
  modal.handleInput('\t');
  expect(dialogs[0]?.activeIndex).toBe(1);
  modal.handleInput('\x0c'); // ctrl+l
  expect(modal.activeSectionIndex).toBe(1);
  expect(dialogs[0]?.focused).toBe(false);
  expect(dialogs[1]?.focused).toBe(true);
  modal.handleInput('\x08');
  expect(modal.activeSectionIndex).toBe(1);
  expect(inputs).toEqual(['\x08']);
  modal.handleInput('\x1b[104;5u'); // unambiguous ctrl+h
  expect(modal.activeSectionIndex).toBe(0);
  expect(dialogs[0]?.activeIndex).toBe(1);
  modal.handleInput('\x1b[104;5u');
  expect(modal.activeSectionIndex).toBe(1);
  modal.handleInput('\x0c');
  expect(modal.activeSectionIndex).toBe(0);
  expect(activations).toEqual([0, 1]);
});

for (const frame of ['inline', 'bordered'] as const) {
  test(`section frame ${frame} contains labels and extra hints without nested framing`, () => {
    const { modal } = fixture(frame);
    const lines = modal.render(100);
    expect(lines[0]).toContain('Section 0');
    expect(lines.join('\n')).toContain('^L/^H Section');
    expect(lines[0]?.startsWith('╭')).toBe(frame === 'bordered');
    expect(lines.at(-1)?.startsWith('╰')).toBe(frame === 'bordered');
    expect(lines.filter(line => line.includes('Section 0'))).toHaveLength(1);
  });
}

test('dispose releases retained layers in every section exactly once', () => {
  const state = fixture();
  state.modal.dispose();
  state.modal.dispose();
  expect(state.disposed()).toBe(4);
});
