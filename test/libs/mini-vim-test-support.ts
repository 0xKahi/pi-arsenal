import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI, TuiMouseEvent } from '@earendil-works/pi-tui';

export function mouse(type: TuiMouseEvent['type'], x: number, y: number, clickCount?: number): TuiMouseEvent {
  return { type, x, y, screenX: x + 10, screenY: y + 20, width: 80, height: 24, button: 'left', shift: false, alt: false, ctrl: false, clickCount };
}

export function createFakeVimTui({ rows = 24, showHardwareCursor = true } = {}): { tui: TUI; writes: string[] } {
  const writes: string[] = [];
  const tui = {
    requestRender() {},
    getShowHardwareCursor: () => showHardwareCursor,
    terminal: {
      rows,
      write(data: string) {
        writes.push(data);
      },
    },
  } as TUI;
  return { tui, writes };
}

export const miniVimTestTheme = {
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as Theme;

export function withIsolatedVimConfig(): { cwd: string; restore(): void } {
  const previous = process.env.PI_CODING_AGENT_DIR;
  const root = mkdtempSync(join(tmpdir(), 'pi-arsenal-vim-'));
  const agentDir = join(root, 'agent');
  const cwd = join(root, 'project');
  mkdirSync(agentDir);
  mkdirSync(cwd);
  process.env.PI_CODING_AGENT_DIR = agentDir;

  return {
    cwd,
    restore() {
      if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previous;
      rmSync(root, { recursive: true, force: true });
    },
  };
}
