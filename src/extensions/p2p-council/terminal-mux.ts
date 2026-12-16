import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { P2pCouncilLayoutConfig } from '../../schemas/p2p-council.config.schema.ts';
import { MUX_COMMAND_TIMEOUT_MS, MUX_INLINE_MAX_CHARS } from './constants.ts';

function parseRexPaneId(stdout: string, context: string): string {
  let result: { block_ids?: unknown } | null;
  try {
    result = JSON.parse(stdout);
  } catch (error) {
    throw new Error(`rex ${context} returned invalid JSON`, { cause: error });
  }
  const paneId = Array.isArray(result?.block_ids) ? result.block_ids[0] : undefined;
  if (typeof paneId !== 'string' || !paneId.trim()) throw new Error(`rex ${context} returned no pane ID`);
  return paneId.trim();
}

export type MuxType = 'rex' | 'tmux';

export interface DetectedMux {
  mux: MuxType;
  paneId: string;
}

/** Rejects when the command cannot be run or exits unsuccessfully. */
type MuxCommandRunner = (command: MuxType, args: string[]) => Promise<{ stdout: string }>;

type SplitDirection = 'right' | 'below';

export type SpawnTarget =
  | { mode?: 'split'; targetPaneId: string; direction: SplitDirection }
  | { mode: 'float'; callerPaneId: string; bounds: [number, number, number, number] };

type SplitPaneOptions = SpawnTarget & {
  mux: MuxType;
  cwd?: string;
  command: string[];
  env?: Record<string, string>;
};

interface SendTextOptions extends DetectedMux {
  text: string;
  spillDir?: string;
  tmuxSubmitDelayMs?: number;
  onSpillFile?: (filePath: string) => void;
}

const runCommand: MuxCommandRunner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { timeout: MUX_COMMAND_TIMEOUT_MS }, (error, stdout) => {
      if (error) reject(error);
      else resolve({ stdout });
    });
  });

export function detectTerminalMux(env: Record<string, string | undefined> = process.env): DetectedMux | undefined {
  const rexBlock = env.REX_BLOCK?.trim();
  if (rexBlock) return { mux: 'rex', paneId: rexBlock };
  if (env.TMUX?.trim()) return { mux: 'tmux', paneId: env.TMUX_PANE?.trim() || '' };
  return undefined;
}

export function stackDirection(mux?: MuxType, layout?: P2pCouncilLayoutConfig): SplitDirection {
  return mux === 'rex' && layout?.layout === 'float' && layout.float.layout !== 'horizontal' ? 'right' : 'below';
}

export class TerminalMux {
  constructor(private readonly run: MuxCommandRunner = runCommand) {}

  computeSplitTarget(opts: {
    callerPaneId: string;
    liveSpawnedPaneIds: string[];
    mux?: MuxType;
    councilLayout?: P2pCouncilLayoutConfig;
  }): SpawnTarget {
    const lastPaneId = opts.liveSpawnedPaneIds.at(-1);
    if (lastPaneId !== undefined) return { targetPaneId: lastPaneId, direction: stackDirection(opts.mux, opts.councilLayout) };
    if (opts.mux === 'rex' && opts.councilLayout?.layout === 'float') {
      const { width, height } = opts.councilLayout.float;
      const centerOffset = (size: number) => Math.max(0, Math.min(1 - size, Math.round(((1 - size) / 2) * 1e6) / 1e6));
      return { mode: 'float', callerPaneId: opts.callerPaneId, bounds: [centerOffset(width), centerOffset(height), width, height] };
    }
    return { targetPaneId: opts.callerPaneId, direction: 'right' };
  }

  async equalizePanes({ mux, paneIds, direction }: { mux: MuxType; paneIds: string[]; direction: SplitDirection }): Promise<void> {
    const n = paneIds.length;
    const first = paneIds[0];
    if (n < 2 || !first) return;
    if (mux === 'rex') {
      // rex api call -s <blockId> session.resize_pane injects session_id even for floating layers.
      for (let i = 0; i < n - 1; i++) {
        const payload = {
          direction: direction === 'right' ? 'horizontal' : 'vertical',
          before_block_id: paneIds[i],
          after_block_id: paneIds[i + 1],
          // Each split contains this member and the remaining chain.
          ratio: 1 / (n - i),
        };
        try {
          await this.run(mux, ['api', 'call', '-s', first, 'session.resize_pane', JSON.stringify(payload)]);
        } catch {
          // A moved pane can invalidate one border without affecting later pairs.
        }
      }
      return;
    }

    // select-layout -E can also resize the caller. Only set member heights.
    const { stdout } = await this.run(mux, ['list-panes', '-t', first, '-F', '#{pane_id} #{pane_height}']);
    const heights = new Map<string, number>();
    for (const line of stdout.trim().split('\n')) {
      const [id, height] = line.split(' ');
      if (id) heights.set(id, Number(height));
    }
    let total = 0;
    for (const id of paneIds) {
      const height = heights.get(id);
      if (height === undefined || !Number.isInteger(height)) return;
      total += height;
    }
    if (total < n) return;
    for (let i = 0; i < n - 1; i++) {
      const height = Math.floor(total / n) + (i < total % n ? 1 : 0);
      const paneId = paneIds[i];
      if (paneId) await this.run(mux, ['resize-pane', '-t', paneId, '-y', String(height)]);
    }
  }

  async splitPane(opts: SplitPaneOptions): Promise<{ paneId: string }> {
    if (opts.mode === 'float') {
      if (opts.mux !== 'rex') throw new Error('Floating pane layout is only supported in rex');
      let windowId: string | undefined;
      try {
        const { stdout } = await this.run('rex', ['block', 'inspect', opts.callerPaneId, '--json']);
        const result = JSON.parse(stdout);
        if (typeof result?.block?.window_id === 'string' && result.block.window_id.trim()) windowId = result.block.window_id;
      } catch {
        // Creating the layer can still succeed without resolving the caller's window.
      }
      const options = {
        command: opts.command,
        ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
        ...(opts.env && Object.keys(opts.env).length ? { env: opts.env } : {}),
      };
      const payload = {
        bounds: opts.bounds,
        focus: false,
        ...(windowId !== undefined ? { window_id: windowId } : {}),
        layout: { block: { flavor: 'com.superlogical.terminal.shell', options } },
      };
      const { stdout } = await this.run('rex', ['api', 'call', '-s', opts.callerPaneId, 'session.new_layer', JSON.stringify(payload)]);
      return { paneId: parseRexPaneId(stdout, 'session.new_layer') };
    }

    const { mux, targetPaneId, direction, cwd, command, env } = opts;
    const envArgs = Object.entries(env ?? {}).map(([key, value]) => `${key}=${value}`);

    if (mux === 'rex') {
      const args = ['split', '-b', targetPaneId, `--split=${direction}`, '--focus=false'];
      if (cwd !== undefined) args.push('-c', cwd);
      // Rex launches the pane in its daemon, so pass environment assignments to the pane command.
      args.push('--json', '--', ...(envArgs.length ? ['env', ...envArgs] : []), ...command);
      const { stdout } = await this.run(mux, args);
      return { paneId: parseRexPaneId(stdout, 'split') };
    }

    const args = ['split-window', direction === 'right' ? '-h' : '-v', '-d'];
    if (targetPaneId) args.push('-t', targetPaneId);
    args.push('-P', '-F', '#{pane_id}');
    if (cwd !== undefined) args.push('-c', cwd);
    for (const assignment of envArgs) args.push('-e', assignment);
    const { stdout } = await this.run(mux, [...args, ...command]);
    const paneId = stdout.trim();
    if (!paneId) throw new Error('tmux split-window returned no pane ID');
    return { paneId };
  }

  async sendText({ mux, paneId, text, spillDir, tmuxSubmitDelayMs, onSpillFile }: SendTextOptions): Promise<void> {
    let payload = text;
    if (text.length > MUX_INLINE_MAX_CHARS || text.includes('\n')) {
      const filePath = resolve(spillDir ?? tmpdir(), `p2p-msg-${randomUUID()}.txt`);
      await writeFile(filePath, text, { mode: 0o600, flag: 'wx' });
      onSpillFile?.(filePath);
      payload = `Read and respond to the council message saved at ${filePath}`;
    }

    if (mux === 'rex') {
      await this.run(mux, ['send', '--submit', '-b', paneId, payload]);
    } else {
      // Keep text and Enter as separate tmux invocations so TUIs like Claude do not treat Enter as part of a paste burst.
      await this.run(mux, ['send-keys', '-t', paneId, '-l', '--', payload]);
      // Codex treats an immediate Enter after a burst of text as another pasted newline.
      if (tmuxSubmitDelayMs) await delay(tmuxSubmitDelayMs);
      await this.run(mux, ['send-keys', '-t', paneId, 'Enter']);
    }
  }

  async closePane({ mux, paneId }: DetectedMux): Promise<void> {
    await this.run(mux, mux === 'rex' ? ['block', 'close', paneId] : ['kill-pane', '-t', paneId]);
  }

  async isPaneAlive({ mux, paneId }: DetectedMux): Promise<boolean> {
    if (!paneId) return false;
    try {
      // Both multiplexers can retain a dead pane after its process exits; verify a live child process.
      if (mux === 'rex') {
        const { stdout } = await this.run(mux, ['block', 'call', '-b', paneId, 'process']);
        return Boolean(JSON.parse(stdout)?.child);
      }
      const { stdout } = await this.run(mux, ['display-message', '-p', '-t', paneId, '#{pane_id}:#{pane_dead}']);
      return stdout.trim() === `${paneId}:0`;
    } catch {
      return false;
    }
  }
}
