import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as sdk from '@earendil-works/pi-coding-agent';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ExtensionAPI, ExtensionContext, KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import { ConfigLoader } from '../../../../src/config/config-loader';
import { ArsenalConfigStore } from '../../../../src/extensions/arsenal/config-store';
import {
  buildMultiverseModalFactory,
  type MultiverseModalResult,
  openMultiverseModal,
} from '../../../../src/extensions/multiverse/modal/open-multiverse-modal.ts';
import { registerMultiverse } from '../../../../src/extensions/multiverse/multiverse.extension.ts';
import type { ModalComponentFactory, SectionedModal } from '../../../../src/libs/modal';
import { PromptCache } from '../../../../src/extensions/multiverse/debug/prompt-cache';
import { PathUtil } from '../../../../src/utils/path.util';

const theme = {
  fg: (color: string, text: string) => `[${color}]${text}[/${color}]`,
  bold: (text: string) => text,
} as Theme;

const keybindings = {
  matches: (data: string, action: string) =>
    ({ tab: 'tui.input.tab', up: 'tui.select.up', down: 'tui.select.down', enter: 'tui.select.confirm', esc: 'tui.select.cancel' })[data] === action,
} as unknown as KeybindingsManager;

const tui = { terminal: { rows: 24 }, requestRender: () => undefined };
let root: string;
let agentDir: string;
let configCtx: Pick<ExtensionContext, 'cwd' | 'isProjectTrusted'>;

beforeEach(() => {
  tui.terminal.rows = 24;
  root = mkdtempSync(join(tmpdir(), 'arsenal-multiverse-modal-'));
  agentDir = join(root, 'agent');
  configCtx = { cwd: join(root, 'project'), isProjectTrusted: () => true };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const parentRole = { kind: 'parent' } as const;
const childRole = {
  kind: 'child',
  identity: { version: 1 as const, agent: 'fixer', parentSessionId: 'parent' },
} as const;

function presetOptions() {
  return [
    {
      selection: { kind: 'baseline' as const },
      agents: [
        { name: 'explorer', model: { provider: 'base-provider', modelId: 'base-model', reasoning: 'low' as const } },
        { name: 'fixer', model: {} },
      ],
    },
    {
      selection: { kind: 'named' as const, name: 'smart' },
      agents: [
        { name: 'explorer', model: { provider: 'base-provider', modelId: 'base-model', reasoning: 'high' as const } },
        { name: 'fixer', model: {} },
      ],
    },
  ];
}

function dialog(
  state: Omit<Parameters<typeof buildMultiverseModalFactory>[0], 'childSessions'> & {
    childSessions?: Parameters<typeof buildMultiverseModalFactory>[0]['childSessions'];
  },
  results: MultiverseModalResult[] = [],
): SectionedModal<MultiverseModalResult> {
  const store = new ArsenalConfigStore(configCtx, { agentDir });
  return buildMultiverseModalFactory({ childSessions: [], ...state }, store)(
    tui as never,
    theme,
    keybindings,
    result => results.push(result),
    'inline',
  ) as SectionedModal<MultiverseModalResult>;
}

describe('Multiverse modal', () => {
  it('initially selects the active persona on Switch Agents', () => {
    const modal = dialog({ activeAgent: 'megamind', role: parentRole, megamindAvailable: true });
    const rendered = modal.render(160).join('\n');

    expect(modal.activeSectionIndex).toBe(0);
    expect(rendered).toContain('[accent][Switch Agents][/accent]');
    expect(rendered).toContain('[muted][Child Sessions][/muted]');
    expect(rendered).toContain('[accent]> [/accent][accent]Megamind[/accent][success] (active)[/success]');
  });

  it('switches sections while preserving tabs and leaves Backspace in the active section', () => {
    const resolvePrompt = mock(async () => 'prompt');
    const modal = dialog({
      activeAgent: 'default', role: parentRole, megamindAvailable: true,
      debug: { agents: ['Megamind', 'fixer', 'explorer'], cache: new PromptCache(join(root, 'cache')), resolvePrompt },
    });
    modal.handleInput('\t');
    expect(modal.render(160).join('\n')).toContain('[accent][Child Sessions][/accent]');
    modal.handleInput('\x0c');
    expect(modal.activeSectionIndex).toBe(1);
    const debug = modal.render(160).join('\n');
    expect(debug).toContain('[accent][System Prompt][/accent]');
    for (const agent of ['Megamind', 'fixer', 'explorer']) expect(debug).toContain(agent);
    expect(resolvePrompt).not.toHaveBeenCalled();
    modal.handleInput('\x08');
    expect(modal.activeSectionIndex).toBe(1);
    // Raw Backspace is ambiguous with Ctrl+H; use the unambiguous CSI-u encoding.
    modal.handleInput('\x1b[104;5u');
    expect(modal.activeSectionIndex).toBe(0);
    expect(modal.render(160).join('\n')).toContain('[accent][Child Sessions][/accent]');
  });

  it('opens Debug previews lazily and supports copy, refresh, and cached reopening', async () => {
    const cache = new PromptCache(join(root, 'cache'));
    let resolutions = 0;
    const resolvePrompt = mock(async (agent: string) => `prompt ${++resolutions} for ${agent}`);
    const copy = spyOn(sdk, 'copyToClipboard').mockImplementation(async () => {});
    const modal = dialog({
      activeAgent: 'default', role: parentRole, megamindAvailable: true,
      debug: { agents: ['Megamind', 'fixer'], cache, resolvePrompt },
    });
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    try {
      modal.handleInput('\x0c');
      expect(resolvePrompt).not.toHaveBeenCalled();
      modal.handleInput('j');
      modal.handleInput('\r');
      await flush();
      expect(resolvePrompt).toHaveBeenCalledWith('fixer');
      expect(modal.render(160).join('\n')).toContain('System Prompt · fixer');
      expect(modal.render(160).join('\n')).toContain('prompt 1 for fixer');
      modal.handleInput('y');
      await flush();
      expect(copy).toHaveBeenCalledWith('prompt 1 for fixer');
      modal.handleInput('r');
      await flush();
      expect(resolvePrompt).toHaveBeenCalledTimes(2);
      expect(cache.read('fixer')?.prompt).toBe('prompt 2 for fixer');
      expect(modal.render(160).join('\n')).toContain('prompt 2 for fixer');
      modal.handleInput('\x1b');
      modal.handleInput('\r');
      expect(resolvePrompt).toHaveBeenCalledTimes(2);
      expect(modal.render(160).join('\n')).toContain('prompt 2 for fixer');
    } finally {
      modal.dispose();
      copy.mockRestore();
    }
  });

  it('switches tabs with Tab and renders the child-session empty state', () => {
    const modal = dialog({ activeAgent: 'default', role: parentRole, megamindAvailable: true });
    modal.handleInput('\t');
    expect(modal.render(60).join('\n')).toContain('No child sessions on this branch.');
  });

  it('loads child sessions only when the Child sessions tab is first activated', () => {
    let loads = 0;
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      childSessions: () => {
        loads++;
        return [];
      },
    });
    modal.render(60);
    expect(loads).toBe(0);
    modal.handleInput('\t');
    modal.render(60);
    modal.handleInput('\t');
    modal.handleInput('\t');
    modal.render(60);
    expect(loads).toBe(1);
  });

  it('renders populated child sessions instead of a placeholder', () => {
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      childSessions: [
        {
          status: 'unavailable',
          childSessionId: 'recorded-child',
          childSessionFile: '/missing',
          agent: 'fixer',
          lastUsed: null,
          reason: 'Missing file',
        },
      ],
    });
    modal.handleInput('\t');
    const rendered = modal.render(160).join('\n');
    expect(rendered).toContain('recorded-child');
    expect(rendered).toContain('[error]unavailable[/error]');
    expect(rendered).not.toContain('Coming soon');
  });

  it('uses Vim navigation and returns the selected parent persona', () => {
    const results: MultiverseModalResult[] = [];
    const modal = dialog({ activeAgent: 'default', role: parentRole, megamindAvailable: true }, results);
    modal.handleInput('j');
    modal.handleInput('\r');
    expect(results).toEqual([{ action: 'select', agent: 'megamind' }]);
  });

  it('marks both options disabled in a child and confirmation has no effect', () => {
    const results: MultiverseModalResult[] = [];
    const modal = dialog({ activeAgent: 'default', role: childRole, megamindAvailable: true }, results);
    const rendered = modal.render(160).join('\n');
    expect(rendered.match(/\(disabled\)/g)).toHaveLength(2);

    modal.handleInput('\r');
    modal.handleInput('j');
    modal.handleInput('\r');
    expect(results).toEqual([]);
    (tui.terminal as { rows: number }).rows = 24;
  });

  it('keeps Megamind disabled when no subagent is available', () => {
    const results: MultiverseModalResult[] = [];
    const modal = dialog({ activeAgent: 'default', role: parentRole, megamindAvailable: false }, results);
    modal.handleInput('j');
    expect(modal.render(160).join('\n')).toContain('[dim]Megamind[/dim][dim] (disabled)[/dim]');
    modal.handleInput('\r');
    expect(results).toEqual([]);
  });

  it('renders grouped preset previews and selects a named preset', () => {
    const results: MultiverseModalResult[] = [];
    const modal = dialog(
      {
        activeAgent: 'default',
        role: parentRole,
        megamindAvailable: true,
        presets: {
          selection: { kind: 'named', name: 'smart' },
          options: presetOptions(),
          parentModel: { provider: 'parent-provider', id: 'parent-model' },
          parentReasoning: 'medium',
        },
      },
      results,
    );

    modal.handleInput('\t');
    const initial = modal.render(120).join('\n');
    expect(initial).toContain('[default]');
    expect(initial).toContain('[smart]');
    expect(initial).toContain('(active)');
    modal.handleInput('j');
    const rendered = modal.render(120).join('\n');
    expect(rendered).toContain('Presets');
    expect(rendered).toContain('explorer:');
    expect(rendered).toContain('[dim]base-model[/dim] [thinkingHigh]▮▮▮▮[/thinkingHigh][dim]▯▯[/dim] [dim]high[/dim]');
    expect(rendered).toContain('[dim]parent-model[/dim] [thinkingMedium]▮▮▮[/thinkingMedium][dim]▯▯▯[/dim] [dim]medium[/dim]');

    modal.handleInput('k');
    modal.handleInput('\r');
    expect(results).toEqual([{ action: 'select-preset', selection: { kind: 'baseline' } }]);
  });

  it('disambiguates a configured default and disables preset confirmation in children', () => {
    const results: MultiverseModalResult[] = [];
    const modal = dialog(
      {
        activeAgent: 'default',
        role: childRole,
        megamindAvailable: true,
        presets: {
          selection: { kind: 'baseline' },
          options: [
            { selection: { kind: 'baseline' as const }, agents: [] },
            { selection: { kind: 'named' as const, name: 'default' }, agents: [] },
          ],
        },
      },
      results,
    );
    modal.handleInput('\t');
    const rendered = modal.render(80).join('\n');
    expect(rendered).toContain('(built-in)');
    expect(rendered).toContain('(configured)');
    expect(rendered).toContain('No available agents.');
    expect(rendered).toContain('(disabled)');
    modal.handleInput('\r');
    expect(results).toEqual([]);
  });

  it('bounds and scrolls an oversized single preset roster with safe text', () => {
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      presets: {
        selection: { kind: 'baseline' },
        options: [
          {
            selection: { kind: 'baseline' as const },
            agents: Array.from({ length: 30 }, (_, index) => ({ name: `agent-${index}\u001b[31m`, model: {} })),
          },
        ],
      },
    });
    modal.handleInput('\t');
    modal.handleInput('\u0004');
    const lines = modal.render(24);
    expect(lines.length <= 12).toBe(true);
    expect(lines.join('\n')).not.toContain('\u001b[31m');
    expect(lines.join('\n')).toContain('(');

    modal.handleInput('G');
    expect(modal.render(24).join('\n')).toContain('agent-29');
  });

  it('scrolls through an oversized group in the multi-preset roster', () => {
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      presets: {
        selection: { kind: 'named', name: 'large' },
        options: [
          { selection: { kind: 'baseline' as const }, agents: [{ name: 'small', model: {} }] },
          {
            selection: { kind: 'named' as const, name: 'large' },
            agents: Array.from({ length: 20 }, (_, index) => ({ name: `large-agent-${index}`, model: {} })),
          },
        ],
      },
    });

    modal.handleInput('\t');
    modal.handleInput('G');
    const rendered = modal.render(120).join('\n');
    expect(rendered).toContain('large-agent-19');
  });

  it('bounds long preset and agent names to the modal width', () => {
    const longPreset = 'preset-' + 'x'.repeat(200);
    const longAgent = 'agent-' + 'y'.repeat(200);
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      presets: {
        selection: { kind: 'named', name: longPreset },
        options: [
          { selection: { kind: 'named' as const, name: longPreset }, agents: [{ name: longAgent, model: {} }] },
          { selection: { kind: 'baseline' as const }, agents: [] },
        ],
      },
    });

    modal.handleInput('\t');
    const rendered = modal.render(40).join('\n');
    expect(rendered).not.toContain(longPreset);
    expect(rendered).not.toContain(longAgent);
  });

  it('previews a labeled parent action, projected child inheritance, and does not apply on inspection', () => {
    const results: MultiverseModalResult[] = [];
    const modal = dialog(
      {
        activeAgent: 'default',
        role: parentRole,
        megamindAvailable: true,
        presets: {
          selection: { kind: 'baseline' },
          parentModel: { provider: 'host-p', id: 'host-m' },
          parentReasoning: 'low',
          options: [
            { selection: { kind: 'baseline' as const }, agents: [{ name: 'fixer', model: {} }] },
            {
              selection: { kind: 'named' as const, name: 'smart' },
              parentOverride: { modelId: 'new-m', reasoning: 'high' as const },
              agents: [
                { name: 'megamind', model: { modelId: 'child-m' } },
                { name: 'fixer', model: {} },
              ],
            },
          ],
        },
      },
      results,
    );
    (tui.terminal as { rows: number }).rows = 60;
    modal.handleInput('\t');
    modal.handleInput('j');
    const rendered = modal.render(160).join('\n');
    expect(rendered).toContain('Parent (on confirm, requested): model new-m (host-p) / reasoning high');
    expect(rendered).toContain('[dim]child-m[/dim] [thinkingHigh]▮▮▮▮[/thinkingHigh][dim]▯▯[/dim] [dim]high[/dim] [muted](host-p)[/muted]');
    expect(rendered).toContain('[dim]new-m[/dim] [thinkingHigh]▮▮▮▮[/thinkingHigh][dim]▯▯[/dim] [dim]high[/dim] [muted](host-p)[/muted]');
    expect(results).toEqual([]);
  });

  it('fills a missing provider or model ID in the parent preview from the live parent', () => {
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      presets: {
        selection: { kind: 'named', name: 'p' },
        parentModel: { provider: 'host-p', id: 'host-m' },
        options: [{ selection: { kind: 'named' as const, name: 'p' }, parentOverride: { provider: 'other-p' }, agents: [] }],
      },
    });
    modal.handleInput('\t');
    expect(modal.render(120).join('\n')).toContain('model host-m (other-p)');
  });

  it('shows the parent action with an empty roster and reasoning-only fields', () => {
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      presets: {
        selection: { kind: 'named', name: 'r' },
        parentModel: { provider: 'host-p', id: 'host-m' },
        options: [{ selection: { kind: 'named' as const, name: 'r' }, parentOverride: { reasoning: 'minimal' as const }, agents: [] }],
      },
    });
    modal.handleInput('\t');
    const rendered = modal.render(120).join('\n');
    expect(rendered).toContain('Parent (on confirm, requested): reasoning minimal');
    expect(rendered).not.toContain('model host-m');
    expect(rendered).toContain('No available agents.');
  });

  it('keeps short tabs compact and cycles Switch Agents, Presets, Child Sessions, then Settings', () => {
    const modal = dialog({
      activeAgent: 'default',
      role: parentRole,
      megamindAvailable: true,
      presets: {
        selection: { kind: 'baseline' },
        options: [{ selection: { kind: 'baseline' as const }, agents: [] }],
        parentModel: { provider: 'parent-provider', id: 'parent-model' },
        parentReasoning: 'medium',
      },
    });

    const initial = modal.render(100);
    expect(initial.length).toBeLessThan(12);
    expect(modal.activeSectionIndex).toBe(0);
    const strip = initial.find(line => line.includes('[accent][Switch Agents][/accent]'));
    expect(strip?.match(/\[(?:accent|muted)\]\[[A-Z][a-z ]*\]\[\/(?:accent|muted)\]/gi)).toEqual([
      '[accent][Switch Agents][/accent]',
      '[muted][Presets][/muted]',
      '[muted][Child Sessions][/muted]',
      '[muted][Settings][/muted]',
    ]);
    modal.handleInput('\t');
    expect(modal.render(160).join('\n')).toContain('[accent][Presets][/accent]');
    expect(modal.render(100).length).toBeLessThan(12);
    modal.handleInput('\t');
    expect(modal.render(100).join('\n')).toContain('No child sessions on this branch.');
    expect(modal.render(100).length).toBeLessThan(12);
    modal.handleInput('\t');
    expect(modal.render(160).join('\n')).toContain('[accent][Settings][/accent]');
    modal.handleInput('\t');
    expect(modal.render(160).join('\n')).toContain('[accent][Switch Agents][/accent]');
  });

  it('shows settings actions for Multiverse only', () => {
    const modal = dialog({ activeAgent: 'default', role: parentRole, megamindAvailable: true });
    modal.handleInput('\u001b[Z');
    const rendered = modal.render(400).join('\n');
    expect(rendered).toContain('[accent][Settings][/accent]');
    expect(rendered).toContain('[accent]Multiverse[/accent]');
    expect(rendered).toContain(`global: ${PathUtil.extensionConfigPath({ type: 'global' }, agentDir)}`);
    expect(rendered).toContain('State: disabled');
    expect(rendered).toContain('[accent]→ [/accent][accent]Enable[/accent]');
    expect(rendered).toContain('saved to the global config.json');
    expect(rendered).toContain('Enable in this project');
    expect(rendered).toContain('saved to the project config.json');
    expect(rendered).toContain('[dim]Enter[/dim][muted] Select[/muted]');
    expect(rendered).toContain('[dim]Tab[/dim][muted] Switch[/muted]');
    expect(rendered).toContain('[dim]Esc[/dim][muted] Close[/muted]');
    expect(rendered).not.toContain('[dim]esc[/dim]');
    for (const absent of ['Disable', 'Reset project override', 'P2P Council', 'Ask User', 'Tmux Popup']) {
      expect(rendered).not.toContain(absent);
    }
  });

  it('disables globally without deactivating Multiverse and shows a warning until close', async () => {
    const configPath = PathUtil.extensionConfigPath({ type: 'global' }, agentDir);
    const initialConfig = { multiverse: { enabled: true, defaultAgent: 'megamind' }, ask_user: { enabled: true } };
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify(initialConfig));
    const config = new ConfigLoader();
    const loaded = config.initializeConfig(configCtx, {
      findExtensionConfig: input => PathUtil.findFile(PathUtil.extensionConfigPath(input, agentDir)),
    });
    expect(loaded.success).toBe(true);

    const handlers = new Map<string, (event: never, ctx: ExtensionContext) => unknown>();
    let command!: (args: string, ctx: ExtensionContext) => Promise<void>;
    let activeTools = ['read'];
    const pi = {
      on: (name: string, handler: (event: never, ctx: ExtensionContext) => unknown) => handlers.set(name, handler),
      registerCommand: (_name: string, { handler }: { handler: typeof command }) => {
        command = handler;
      },
      registerFlag: () => {},
      getFlag: () => undefined,
      getThinkingLevel: () => 'off',
      registerTool: () => undefined,
      getAllTools: () => ['read', 'spawn'].map(name => ({ name })),
      getActiveTools: () => activeTools,
      setActiveTools: (tools: string[]) => {
        activeTools = tools;
      },
      events: { emit: () => undefined, on: () => undefined },
    } as unknown as ExtensionAPI;

    let modal!: SectionedModal<MultiverseModalResult>;
    let onRender = () => {};
    const ctx = {
      ...configCtx,
      mode: 'tui',
      getSystemPrompt: () => 'Host prompt',
      sessionManager: { getEntries: () => [], getBranch: () => [] },
      ui: {
        notify: () => undefined,
        custom: (factory: ModalComponentFactory<MultiverseModalResult>) => {
          const { promise, resolve } = Promise.withResolvers<MultiverseModalResult>();
          modal = factory({ ...tui, requestRender: () => onRender() } as never, theme, keybindings, resolve, 'inline') as typeof modal;
          return promise;
        },
      },
    } as unknown as ExtensionContext;
    const activation = registerMultiverse(pi, { config, agentDir, globalAgentsDirectory: agentDir, projectAgentsDirectory: configCtx.cwd });
    handlers.get('session_start')?.({} as never, ctx);
    expect(activeTools).toContain('spawn');

    const opened = command('', ctx);
    modal.handleInput('\u001b[Z');
    const settings = modal.render(160).join('\n');
    expect(settings).toContain('State: enabled');
    expect(settings).not.toContain('project override:');
    expect(settings).toContain('[accent]→ [/accent][accent]Disable[/accent]');
    expect(settings).toContain('saved to the global config.json');
    modal.handleInput('\r');
    // The input render is synchronous; wait for the render triggered by the completed write.
    const finished = Promise.withResolvers<void>();
    onRender = finished.resolve;
    await finished.promise;
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      ...initialConfig,
      multiverse: { ...initialConfig.multiverse, enabled: false },
    });
    expect(config.getMultiverse().enabled).toBe(true);
    expect(activation.parentAgentState.getActive()).toBe('megamind');
    expect(activeTools).toContain('spawn');
    const expectBottomWarning = () => {
      const lines = modal.render(160);
      const warning = 'reload for changes to take effect';
      expect(lines.filter(line => line.includes(warning))).toHaveLength(1);
      expect(lines.at(-3)).toContain(warning);
      expect(lines.at(-3)).toContain('[warning]');
    };
    expectBottomWarning();
    modal.handleInput('\t');
    expect(modal.render(160).join('\n')).toContain('[accent][Switch Agents][/accent]');
    expectBottomWarning();
    modal.handleInput('\u001b');
    await opened;

    const reopened = command('', ctx);
    expect(modal.render(160).join('\n')).toContain('[accent][Switch Agents][/accent]');
    modal.handleInput('\u001b[Z');
    expect(modal.render(160).join('\n')).toContain('State: disabled');
    expect(modal.render(160).join('\n')).not.toContain('reload for changes to take effect');
    modal.handleInput('\u001b');
    await reopened;
  });

  it('presents with the shared inline modal host', async () => {
    const options: unknown[] = [];
    const ctx = {
      ...configCtx,
      ui: {
        custom: (_factory: unknown, value: unknown) => {
          options.push(value);
          return Promise.resolve({ action: 'close' });
        },
      },
    };
    await openMultiverseModal(ctx as never, { childSessions: [], activeAgent: 'default', role: parentRole, megamindAvailable: true }, { agentDir });
    expect(options).toEqual([undefined]);
  });
});
