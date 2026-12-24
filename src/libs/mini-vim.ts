import { type MiniVimFactory, PiMiniVim } from '@0xkahi/pi-vim-keys/mini';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, type TUI, type TuiMouseEvent, type TuiMouseEventResult } from '@earendil-works/pi-tui';

/** Maps the last visible slice of one mini-vim control back to its full render. */
export class MiniVimViewport {
  private offset = 0;
  private top = 0;
  private height = 0;
  private visible = 0;

  public crop(rows: string[], top: number, room = rows.length): string[] {
    this.top = top;
    this.height = rows.length;
    this.visible = Math.max(0, Math.min(room, rows.length));
    this.offset = Math.min(this.offset, rows.length - this.visible);
    const caret = rows.findIndex(row => row.includes(CURSOR_MARKER));
    if (caret >= 0 && this.visible > 0) {
      this.offset = Math.min(caret, Math.max(this.offset, caret - this.visible + 1));
    }
    return rows.slice(this.offset, this.offset + this.visible);
  }

  public handleMouse(
    event: TuiMouseEvent,
    control: { handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined },
  ): TuiMouseEventResult | undefined {
    if (!this.visible) return;
    const y = event.y - this.top;
    if (event.type !== 'drag' && event.type !== 'release' && (event.x < 0 || event.x >= event.width || y < 0 || y >= this.visible)) return;
    return control.handleMouse({ ...event, y: y + this.offset, height: this.height });
  }
}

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
