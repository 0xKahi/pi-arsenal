import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ArsenalConfigStore } from '../../../src/extensions/arsenal/config-store';
import { ARSENAL_FEATURES } from '../../../src/extensions/arsenal/features';

describe('ArsenalConfigStore', () => {
  let root: string;
  let agentDir: string;
  let cwd: string;
  let globalPath: string;
  let projectPath: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pi-arsenal-store-'));
    agentDir = join(root, 'agent');
    cwd = join(root, 'project');
    globalPath = join(agentDir, 'extensions/pi-arsenal/config.json');
    projectPath = join(cwd, '.pi/extensions/pi-arsenal/config.json');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const createStore = (trusted = true) => new ArsenalConfigStore({ cwd, isProjectTrusted: () => trusted }, { agentDir });

  const writeConfig = (path: string, data: unknown) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(data));
  };

  test('defines the displayed feature order and which features have their own modals', () => {
    expect(ARSENAL_FEATURES.map(({ id, hasOwnModal }) => [id, hasOwnModal])).toEqual([
      ['multiverse', true],
      ['p2p_council', true],
      ['ask_user', false],
      ['tmux_popup', false],
    ]);
  });

  test('a trusted project false override wins over global true', () => {
    writeConfig(globalPath, { multiverse: { enabled: true } });
    writeConfig(projectPath, { multiverse: { enabled: false } });
    expect(createStore().read().features.multiverse).toEqual({ global: true, project: false, enabled: false, source: 'project' });
  });

  test('an unset feature is disabled from default', () => {
    writeConfig(globalPath, { tmux_popup: { width: 80 } });
    expect(createStore().read().features.tmux_popup).toEqual({ global: undefined, project: undefined, enabled: false, source: 'default' });
  });

  test('ignores both values and errors from an untrusted project file', () => {
    writeConfig(projectPath, { ask_user: { enabled: true } });
    const store = createStore(false);
    expect(store.read().features.ask_user).toEqual({ global: undefined, project: undefined, enabled: false, source: 'default' });
    writeFileSync(projectPath, '{broken');
    expect(store.read().errors).toEqual([]);
  });

  test('reads external edits even when the same store is reused', () => {
    const store = createStore();
    expect(store.read().features.ask_user.source).toBe('default');
    writeConfig(globalPath, { ask_user: { enabled: true } });
    expect(store.read().features.ask_user).toEqual({ global: true, project: undefined, enabled: true, source: 'global' });
    writeConfig(globalPath, { ask_user: { enabled: false } });
    expect(store.read().features.ask_user).toEqual({ global: false, project: undefined, enabled: false, source: 'global' });
  });

  test('names unreadable or malformed files and treats the broken layer as unset', () => {
    writeConfig(globalPath, { ask_user: { enabled: true } });
    mkdirSync(projectPath, { recursive: true });
    const store = createStore();
    const snapshot = store.read();
    expect(snapshot.features.ask_user.source).toBe('global');
    expect(snapshot.errors).toEqual([expect.stringContaining(projectPath)]);

    writeFileSync(globalPath, '{broken');
    const bothBroken = store.read();
    expect(bothBroken.features.ask_user.source).toBe('default');
    expect(bothBroken.errors).toEqual([expect.stringContaining(globalPath), expect.stringContaining(projectPath)]);
  });

  test('creates a new global file and directory in the expected format', async () => {
    const store = createStore(false);
    await store.setEnabled('tmux_popup', 'global', true);
    expect(readFileSync(globalPath, 'utf8')).toBe(JSON.stringify({ tmux_popup: { enabled: true } }, null, 2) + '\n');
  });

  test('project writes preserve the schema, unrelated keys, and other feature settings', async () => {
    const original = {
      $schema: 'some-schema',
      p2p_council: { layout: 'overlay' },
      multiverse: { subagents: { fixer: { enabled: false } } },
      unknown: { leave: ['this alone'] },
    };
    writeConfig(projectPath, original);
    await createStore().setEnabled('p2p_council', 'project', false);
    expect(JSON.parse(readFileSync(projectPath, 'utf8'))).toEqual({
      ...original,
      p2p_council: { layout: 'overlay', enabled: false },
    });
  });

  test('reset removes only enabled, preserves empty feature objects, and exposes the global value', async () => {
    writeConfig(globalPath, { multiverse: { enabled: true } });
    writeConfig(projectPath, { multiverse: { enabled: false, maxConcurrency: 3 }, ask_user: { enabled: true } });
    const store = createStore();
    await store.resetProjectOverride('multiverse');
    await store.resetProjectOverride('ask_user');
    expect(JSON.parse(readFileSync(projectPath, 'utf8'))).toEqual({ multiverse: { maxConcurrency: 3 }, ask_user: {} });
    expect(store.read().features.multiverse).toEqual({ global: true, project: undefined, enabled: true, source: 'global' });
  });

  test.each(['{invalid\n', 'null\n', '[1, 2]\n'])('refuses to set or reset %j without changing any bytes', async contents => {
    mkdirSync(dirname(projectPath), { recursive: true });
    writeFileSync(projectPath, contents);
    const store = createStore();
    await expect(store.setEnabled('ask_user', 'project', true)).rejects.toThrow(projectPath);
    await expect(store.resetProjectOverride('ask_user')).rejects.toThrow(projectPath);
    expect(readFileSync(projectPath, 'utf8')).toBe(contents);
  });

  test('re-checks trust and refuses both types of project write when trust changes', async () => {
    const contents = '{"ask_user":{"enabled":false}}';
    writeConfig(projectPath, JSON.parse(contents));
    let trusted = true;
    const store = new ArsenalConfigStore({ cwd, isProjectTrusted: () => trusted }, { agentDir });
    expect(store.read().features.ask_user.project).toBe(false);
    trusted = false;
    await expect(store.setEnabled('ask_user', 'project', true)).rejects.toThrow(projectPath);
    await expect(store.resetProjectOverride('ask_user')).rejects.toThrow(projectPath);
    expect(readFileSync(projectPath, 'utf8')).toBe(contents);
  });

  test('a global write is persisted even while shadowed by a project override', async () => {
    writeConfig(projectPath, { ask_user: { enabled: false } });
    const store = createStore();
    await store.setEnabled('ask_user', 'global', true);
    expect(JSON.parse(readFileSync(globalPath, 'utf8'))).toEqual({ ask_user: { enabled: true } });
    expect(store.read().features.ask_user).toEqual({ global: true, project: false, enabled: false, source: 'project' });
  });
});
