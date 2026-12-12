import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  ExtensionUIContext,
  KeybindingsManager,
  Theme,
} from '@earendil-works/pi-coding-agent';
import type { Component, TUI } from '@earendil-works/pi-tui';
import piArsenalExtension from '../../../index';
import { ConfigLoader } from '../../../src/config/config-loader';
import { piVimKeyEventId } from '../../../src/constants';
import { registerArsenal } from '../../../src/extensions/arsenal/arsenal.extension';
import { PI_VIM_KEY_EVENT_ID as MULTIVERSE_EVENT } from '../../../src/extensions/multiverse/constants';
import { PI_VIM_KEY_EVENT_ID as COUNCIL_EVENT } from '../../../src/extensions/p2p-council/constants';
import { PathUtil } from '../../../src/utils/path.util';

type CommandHandler = Parameters<ExtensionAPI['registerCommand']>[1]['handler'];
type SessionStartHandler = (event: { type: 'session_start'; reason: 'startup' }, ctx: ExtensionContext) => unknown;
const arsenalEvent = piVimKeyEventId('open_arsenal');
const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as Theme;
const tui = { requestRender: () => {} } as unknown as TUI;
const keybindings = { matches: () => false } as unknown as KeybindingsManager;

function makeHost(cwd: string, mode: ExtensionContext['mode'] = 'tui') {
  const commands = new Map<string, CommandHandler>();
  const startHandlers: SessionStartHandler[] = [];
  const keyHandlers = new Map<string, () => void>();
  const notifications: { message: string; level: string }[] = [];
  const emitted: { channel: string; payload: unknown; mounted: boolean }[] = [];
  const presentations: unknown[] = [];
  let component: Component | undefined;

  const pi = {
    registerCommand: (name: string, { handler }: { handler: CommandHandler }) => commands.set(name, handler),
    on: (event: string, handler: SessionStartHandler) => {
      if (event === 'session_start') startHandlers.push(handler);
    },
    events: {
      on: (channel: string, handler: () => void) => keyHandlers.set(channel, handler),
      emit: (channel: string, payload: unknown) => {
        emitted.push({ channel, payload, mounted: component !== undefined });
        keyHandlers.get(channel)?.();
      },
    },
    registerMessageRenderer: () => {},
    registerFlag: () => {},
    registerTool: () => {},
    getActiveTools: () => [],
    setActiveTools: () => {},
  } as unknown as ExtensionAPI;

  const custom: ExtensionUIContext['custom'] = (factory, options) => {
    presentations.push(options);
    return new Promise(resolve => {
      const mounted = factory(tui, theme, keybindings, value => {
        component = undefined;
        resolve(value);
      });
      // Arsenal mounts synchronously, like other ModalDialog-based views.
      if ('render' in mounted) component = mounted;
    });
  };
  const ctx = {
    cwd,
    mode,
    isProjectTrusted: () => false,
    ui: { custom, notify: (message: string, level: string) => notifications.push({ message, level }) },
  } as unknown as ExtensionCommandContext;

  return {
    pi,
    ctx,
    commands,
    keyHandlers,
    notifications,
    emitted,
    presentations,
    start: () => {
      for (const handler of [...startHandlers]) handler({ type: 'session_start', reason: 'startup' }, ctx);
    },
    command: () => {
      const registered = commands.get('open-arsenal');
      if (!registered) throw new Error('/open-arsenal was not registered');
      return registered('', ctx);
    },
    input: (...keys: string[]) => {
      for (const key of keys) component?.handleInput?.(key);
    },
    render: () => component?.render(240).join('\n'),
  };
}

describe('Arsenal entry points and routing', () => {
  let root: string;
  let cwd: string;
  let globalPath: string;
  let originalAgentDir: string | undefined;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pi-arsenal-extension-'));
    cwd = join(root, 'project');
    const agentDir = join(root, 'agent');
    originalAgentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    globalPath = PathUtil.extensionConfigPath({ type: 'global' }, agentDir);
  });

  afterEach(() => {
    if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
    rmSync(root, { recursive: true, force: true });
  });

  const writeGlobal = (data: unknown) => {
    mkdirSync(dirname(globalPath), { recursive: true });
    writeFileSync(globalPath, JSON.stringify(data));
  };

  const startArsenal = (mode: ExtensionContext['mode'] = 'tui') => {
    const host = makeHost(cwd, mode);
    const config = new ConfigLoader();
    expect(config.initializeConfig(host.ctx).success).toBe(true);
    registerArsenal(host.pi, { config });
    host.start();
    return host;
  };

  test('index registers and opens Arsenal with all features disabled', async () => {
    const host = makeHost(cwd);
    piArsenalExtension(host.pi);
    host.start();
    expect([...host.commands.keys()]).toEqual(['open-arsenal']);
    expect(host.keyHandlers.has(arsenalEvent)).toBe(true);

    const command = host.command();
    expect(host.presentations).toEqual([undefined]);
    expect(host.render()).toMatch(/Multiverse +disabled · default/);
    expect(host.render()?.match(/disabled · default/g)).toHaveLength(4);
    host.input('q');
    await command;
    expect(host.emitted).toEqual([]);
  });

  test('Pi Vim uses the latest session context and opens the same inline modal', async () => {
    const host = startArsenal();
    host.pi.events.emit(arsenalEvent, undefined);
    const rendered = host.render();
    expect(rendered).toMatch(/Multiverse +disabled · default/);
    host.input('q');

    const command = host.command();
    expect(host.render()).toBe(rendered);
    expect(host.presentations).toEqual([undefined, undefined]);
    host.input('q');
    await command;
  });

  test('notifies instead of opening a modal outside the TUI', async () => {
    const host = startArsenal('print');
    await host.command();
    expect(host.presentations).toEqual([]);
    expect(host.notifications).toEqual([{ message: '/open-arsenal requires the TUI.', level: 'warning' }]);
  });

  const activeFeatures = [
    { id: 'multiverse', label: 'Multiverse', steps: [], channel: MULTIVERSE_EVENT },
    { id: 'p2p_council', label: 'P2P Council', steps: ['j'], channel: COUNCIL_EVENT },
  ];

  test.each(activeFeatures)('opens active $label on its existing channel only after Arsenal closes', async ({ id, label, steps, channel }) => {
    writeGlobal({ [id]: { enabled: true } });
    const host = startArsenal();
    const command = host.command();
    expect(host.render()).toMatch(new RegExp(`${label} +enabled · global`));
    host.input(...steps, '\r');
    expect(host.emitted).toEqual([]);
    await command;
    expect(host.emitted).toEqual([{ channel, payload: undefined, mounted: false }]);
  });

  test.each(activeFeatures)('opens settings for $label when inactive', async ({ label, steps }) => {
    const host = startArsenal();
    const command = host.command();
    host.input(...steps, '\r');
    expect(host.render()).toContain(`  ${label}\n`);
    expect(host.render()).toContain('State: disabled');
    expect(host.render()).toMatch(/→ Enable +saved to the global config\.json/);
    host.input('q', 'q');
    await command;
    expect(host.emitted).toEqual([]);
  });

  test('disabled on disk but active at session start still opens Multiverse', async () => {
    writeGlobal({ multiverse: { enabled: true } });
    const host = startArsenal();
    writeGlobal({ multiverse: { enabled: false } });
    const command = host.command();
    expect(host.render()).toMatch(/Multiverse +disabled · global/);
    host.input('\r');
    await command;
    expect(host.emitted).toEqual([{ channel: MULTIVERSE_EVENT, payload: undefined, mounted: false }]);
  });

  test('enabled on disk but inactive at session start still opens Multiverse settings', async () => {
    const host = startArsenal();
    writeGlobal({ multiverse: { enabled: true } });
    const command = host.command();
    expect(host.render()).toMatch(/Multiverse +enabled · global/);
    host.input('\r');
    expect(host.render()).toMatch(/→ Disable +saved to the global config\.json/);
    host.input('q', 'q');
    await command;
    expect(host.emitted).toEqual([]);
  });

  test('README documents the registered Arsenal event', () => {
    const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
    expect(readme).toContain(`\`${arsenalEvent}\``);
  });
});
