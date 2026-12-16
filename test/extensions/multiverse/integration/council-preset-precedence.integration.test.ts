import { expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type ExtensionAPI, type ExtensionContext, parseArgs, SessionManager } from '@earendil-works/pi-coding-agent';
import { WebSocket } from 'ws';
import { ConfigLoader, type ConfigResolver } from '../../../../src/config/config-loader.ts';
import { restorePresetSelection } from '../../../../src/extensions/multiverse/agents/preset-selection.ts';
import { registerMultiverse } from '../../../../src/extensions/multiverse/multiverse.extension.ts';
import { runSpawn } from '../../../../src/extensions/multiverse/orchestrator/spawn-orchestrator.ts';
import { ChildRuntime } from '../../../../src/extensions/multiverse/runtime/child-runtime.ts';
import { ChildSessionRepository } from '../../../../src/extensions/multiverse/runtime/child-session-repository.ts';
import type { createSpawnTool } from '../../../../src/extensions/multiverse/tools/spawn/spawn.tool.ts';
import { PiMemberSpawner } from '../../../../src/extensions/p2p-council/state/pi-member-spawner.ts';
import { TerminalMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import { startFakeModelServer } from './fake-model-server.ts';

it('preserves council variant settings across member-local startup, /new and saved-lineup resume', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'arsenal-council-precedence-'));
  const server = await startFakeModelServer();
  try {
    const hostCwd = path.join(root, 'host');
    const memberCwd = path.join(root, 'member');
    const definitionsDirectory = path.join(root, 'agents');
    const sessions = path.join(root, 'sessions');
    for (const directory of [hostCwd, memberCwd, definitionsDirectory, sessions]) mkdirSync(directory);
    for (const name of ['fixer', 'inherited']) {
      writeFileSync(
        path.join(definitionsDirectory, `${name}.md`),
        `---\nname: ${name}\ntools: [read]\nskills: []\nmetadata: ["test"]\n---\nReply briefly.`,
      );
    }
    const writeConfig = (cwd: string, childModel: string, parentModel: string) => {
      writeFileSync(
        path.join(cwd, 'config.json'),
        JSON.stringify({
          multiverse: {
            enabled: true,
            defaultAgent: 'megamind',
            defaultPreset: 'other',
            presets: {
              smart: {
                megamind: { provider: server.model.provider, modelId: parentModel, reasoning: 'high' },
                fixer: { provider: server.model.provider, modelId: childModel, reasoning: 'medium' },
              },
              other: { fixer: { modelId: 'wrong-default-child' }, megamind: { reasoning: 'max' } },
              saved: { fixer: { provider: server.model.provider, modelId: 'saved-child', reasoning: 'medium' } },
            },
          },
        }),
      );
    };
    writeConfig(hostCwd, 'host-child', 'host-parent');
    writeConfig(memberCwd, 'member-child', 'member-parent');
    const resolver: ConfigResolver = {
      findExtensionConfig: input =>
        input.type === 'global'
          ? { exists: false, path: path.join(root, 'absent-global.json') }
          : { exists: true, path: path.join(input.cwd, 'config.json') },
    };
    const hostConfig = new ConfigLoader();
    expect(hostConfig.initializeConfig({ cwd: hostCwd, isProjectTrusted: () => true }, resolver).success).toBe(true);
    expect(hostConfig.getMultiverse().presets?.smart?.fixer?.modelId).toBe('host-child');

    // Only the terminal and registration transport are substituted. The argv is built by
    // the production spawner, not reconstructed from the expected flags in this test.
    let command: string[] = [];
    let launchCwd: string | undefined;
    const mux = { mux: 'tmux', paneId: '%0' } as const;
    const session = { name: 'integration', port: 1, token: 'isolated-test' };
    const spawner = new PiMemberSpawner(
      {
        equalizePanes: async () => {},
        computeSplitTarget: new TerminalMux().computeSplitTarget,
        isPaneAlive: async () => true,
        closePane: async () => {},
        sendText: async () => {},
        splitPane: async options => {
          command = options.command;
          launchCwd = options.cwd;
          spawner.claimRegistration({ readyState: WebSocket.OPEN } as WebSocket, { name: 'worker', cwd: memberCwd }, () => {});
          return { paneId: '%1' };
        },
      },
      1000,
      () => 'host',
      () => [],
      candidate => candidate === session,
    );
    const variant = { provider: server.model.provider, modelId: 'variant-parent', reasoning: 'low', multiversePreset: 'smart' } as const;
    const spawned = await spawner.spawn(
      'worker',
      undefined,
      memberCwd,
      'worker-variant',
      variant,
      { name: 'host', cwd: hostCwd },
      mux,
      session,
      () => true,
    );
    expect(spawned.success).toBe(true);
    expect(launchCwd).toBe(memberCwd);
    expect(launchCwd).not.toBe(hostCwd);
    expect(command[0]).toBe('pi');
    const argv = command.slice(1);
    expect(argv.filter(arg => arg.startsWith('--multiversePreset'))).toEqual(['--multiversePreset=smart']);
    const parsed = parseArgs(argv);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.provider).toBe(variant.provider);
    expect(parsed.model).toBe(variant.modelId);
    expect(parsed.thinking).toBe('low');
    expect(parsed.unknownFlags.get('multiversePreset')).toBe('smart');

    const config = new ConfigLoader();
    const notifications: string[] = [];
    const loadMember = () => {
      const loaded = config.initializeConfig({ cwd: memberCwd, isProjectTrusted: () => true }, resolver);
      expect(loaded.success).toBe(true);
      if (loaded.success) expect(loaded.warnings).toEqual([]);
    };
    loadMember();
    expect(config.getMultiverse().presets?.smart?.fixer?.modelId).toBe('member-child');
    const models = new Map(
      ['variant-parent', 'member-parent', 'member-child', 'new-local-child', 'host-child', 'saved-child'].map(id => [
        id,
        { ...server.model, id, name: id, reasoning: true },
      ]),
    );
    const host = { model: models.get(parsed.model ?? ''), level: parsed.thinking, calls: [] as string[] };
    if (!host.model) throw new Error('missing parsed variant model');
    let manager = SessionManager.create(memberCwd, sessions);
    const handlers = new Map<string, (event: never, ctx: ExtensionContext) => unknown>();
    let tool: ReturnType<typeof createSpawnTool>;
    let commandHandler: ((args: string, ctx: ExtensionContext) => Promise<void>) | undefined;
    let modalResult: unknown = { action: 'close' };
    let activeTools = ['read', 'spawn'];
    const pi = {
      registerFlag: () => {},
      getFlag: (name: string) => parsed.unknownFlags.get(name),
      registerTool: (value: typeof tool) => {
        tool = value;
      },
      registerCommand: (_name: string, spec: { handler: typeof commandHandler }) => {
        commandHandler = spec.handler;
      },
      on: (name: string, handler: (event: never, ctx: ExtensionContext) => unknown) => handlers.set(name, handler),
      getAllTools: () => ['read', 'spawn'].map(name => ({ name })),
      getActiveTools: () => activeTools,
      setActiveTools: (names: string[]) => {
        activeTools = names;
      },
      getThinkingLevel: () => host.level,
      setThinkingLevel: (level: typeof host.level) => {
        host.calls.push(`thinking:${level}`);
        host.level = level;
      },
      setModel: async (model: typeof host.model) => {
        host.calls.push(`model:${model?.id}`);
        host.model = model;
        return true;
      },
      appendEntry: (customType: string, data: unknown) => manager.appendCustomEntry(customType, data),
      events: { emit: () => {}, on: () => {} },
    } as unknown as ExtensionAPI;
    const ctx = {
      cwd: memberCwd,
      mode: 'tui',
      get model() {
        return host.model;
      },
      get thinkingLevel() {
        return host.level;
      },
      get sessionManager() {
        return manager;
      },
      modelRegistry: {
        find: (provider: string, id: string) => (provider === server.model.provider ? models.get(id) : undefined),
        getApiKeyAndHeaders: async () => ({ ok: true, apiKey: 'test-key' }),
      },
      isProjectTrusted: () => true,
      ui: { notify: (message: string) => notifications.push(message), custom: async () => modalResult },
    } as unknown as ExtensionContext;
    registerMultiverse(pi, {
      config,
      argv,
      definitionsDirectory,
      globalAgentsDirectory: path.join(root, 'absent-global-agents'),
      projectAgentsDirectory: path.join(root, 'absent-project-agents'),
      repository: new ChildSessionRepository({ root: path.join(root, 'children') }),
      spawnRun: (input, deps, options) => runSpawn(input, { ...deps, runtime: new ChildRuntime({ agentDir: server.agentDir }) }, options),
    });
    const seedMetadata = () => {
      manager.appendModelChange(variant.provider, variant.modelId);
      manager.appendThinkingLevelChange('low');
    };
    const start = async (reason: string) => {
      loadMember();
      await handlers.get('session_start')?.({ type: 'session_start', reason } as never, ctx);
      expect(host.calls).toEqual([]);
      expect(host.model?.id).toBe('variant-parent');
      expect(host.level).toBe('low');
    };
    const selectionRecords = () => manager.getEntries().filter(entry => entry.type === 'custom' && entry.customType === 'arsenal-multiverse-preset');
    const children = async (expectedChild: string) => {
      const requestsBefore = server.requests.length;
      const result = await tool.execute(
        'children',
        {
          context: 'test',
          tasks: [
            { action: 'create', agent: 'fixer', task: 'reply' },
            { action: 'create', agent: 'inherited', task: 'reply' },
          ],
        },
        undefined,
        undefined,
        ctx as never,
      );
      expect(result.details?.interactions.map(item => item.status)).toEqual(['success', 'success']);
      expect(result.details?.interactions.map(item => item.telemetry.thinkingLevel)).toEqual([
        expectedChild === 'variant-parent' ? 'low' : 'medium',
        'low',
      ]);
      expect(
        server.requests
          .slice(requestsBefore)
          .map(request => request.model)
          .sort(),
      ).toEqual([expectedChild, 'variant-parent'].sort());
    };
    seedMetadata();
    await start('startup');
    expect(restorePresetSelection(manager.getEntries())).toEqual({ kind: 'named', name: 'smart' });
    expect(selectionRecords()).toHaveLength(1);
    await children('member-child');

    // A manual lineup change does not consume the process-lifetime selector.
    modalResult = { action: 'select-preset', selection: { kind: 'baseline' } };
    await commandHandler?.('', ctx);
    expect(restorePresetSelection(manager.getEntries())).toEqual({ kind: 'baseline' });
    manager = SessionManager.create(memberCwd, sessions);
    writeConfig(memberCwd, 'new-local-child', 'member-parent');
    seedMetadata();
    await start('new');
    expect(restorePresetSelection(manager.getEntries())).toEqual({ kind: 'named', name: 'smart' });
    expect(selectionRecords()).toHaveLength(1);
    await children('new-local-child');

    // Save a lineup conflicting with the original CLI selector, materialize the real
    // session file, then reopen it. Restoration must not reselect smart or call setters.
    modalResult = { action: 'select-preset', selection: { kind: 'named', name: 'saved' } };
    await commandHandler?.('', ctx);
    manager.appendMessage({
      role: 'assistant',
      content: [{ type: 'text', text: 'persist' }],
      api: server.model.api,
      provider: variant.provider,
      model: variant.modelId,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: Date.now(),
    });
    const saved = manager.getSessionFile();
    if (!saved) throw new Error('missing saved session path');
    expect(existsSync(saved)).toBe(true);
    manager = SessionManager.open(saved);
    const count = selectionRecords().length;
    await start('resume');
    expect(selectionRecords()).toHaveLength(count);
    expect(restorePresetSelection(manager.getEntries())).toEqual({ kind: 'named', name: 'saved' });
    await children('saved-child');
    expect(notifications).toEqual([]);
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(server.agentDir, { recursive: true, force: true });
  }
});
