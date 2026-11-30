import { type MiniVimFactory, PiMiniVim } from '@0xkahi/pi-vim-keys/mini';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';

export type ModalVim = Pick<MiniVimFactory, 'createEditor' | 'createInput'> & {
  disposeAll(): void;
};

export function createModalVim({
  tui,
  theme,
  cwd,
  onConfigError,
}: {
  tui: TUI;
  theme: Theme;
  cwd: string;
  onConfigError?: (message: string) => void;
}): ModalVim {
  const factory = PiMiniVim.create({ tui, theme, cwd });
  for (const { path, message } of factory.configErrors) {
    onConfigError?.(`pi-vim-keys config ${path}: ${message}`);
  }

  const controls = new Set<{ dispose(): void }>();
  function track<T extends { dispose(): void }>(control: T): T {
    const dispose = control.dispose.bind(control);
    // A popped layer can dispose its control before or after modal teardown.
    control.dispose = () => {
      if (controls.delete(control)) dispose();
    };
    controls.add(control);
    return control;
  }

  return {
    createEditor: options => track(factory.createEditor(options)),
    createInput: options => track(factory.createInput(options)),
    disposeAll() {
      for (const control of controls) control.dispose();
    },
  };
}
