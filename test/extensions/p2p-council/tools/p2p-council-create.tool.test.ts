import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Value } from 'typebox/value';
import { P2P_COUNCIL_NAMESPACE } from '../../../../src/extensions/p2p-council/constants.ts';
import { P2pCouncilState } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util.ts';
import { createP2pCouncilCreateTool } from '../../../../src/extensions/p2p-council/tools/p2p-council-create.tool.ts';
import { PathUtil } from '../../../../src/utils/path.util.ts';

describe('p2p_council__create', () => {
  let dir: string;
  let state: P2pCouncilState;
  let env: { REX_BLOCK?: string; TMUX?: string; TMUX_PANE?: string };
  const onConnected = mock(() => {});

  beforeEach(() => {
    const { REX_BLOCK, TMUX, TMUX_PANE } = process.env;
    env = { REX_BLOCK, TMUX, TMUX_PANE };
    delete process.env.REX_BLOCK;
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
    onConnected.mockClear();
    dir = mkdtempSync(join(tmpdir(), 'p2p-create-'));
    state = new P2pCouncilState({
      registry: new CouncilRegistry(PathUtil.findFile(dir)),
      identity: { name: 'default-name', role: 'default-role', cwd: '/tmp/default' },
      getModelId: () => 'model',
      getContextSnapshot: () => ({ tokens: 0, contextWindow: 1 }),
      isIdle: () => true,
      deliverBatch: () => {},
      runRemotePrompt: () => {},
      notify: () => {},
      onChange: () => {},
    });
  });

  afterEach(() => {
    state.dispose();
    rmSync(dir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const tool = createP2pCouncilCreateTool(() => state, onConnected);
  const create = async (params: { memberName?: string; role?: string } = {}) => {
    const result = await tool.execute('id', params, undefined, undefined, undefined as never);
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    return result;
  };
  const self = () => state.getRoster().find(entry => entry.isSelf)?.identity;

  test('is namespaced and hidden unless exposed explicitly', () => {
    expect(tool.name).toBe('p2p_council__create');
    expect(tool.namespace).toBe(P2P_COUNCIL_NAMESPACE);
    expect(tool.exposure).toBe('hidden');
    expect(createP2pCouncilCreateTool(() => state, onConnected, 'codemode').exposure).toBe('codemode');
  });

  test('creates a council with the default identity', async () => {
    const result = await create();
    const councilName = state.getCouncilName();

    if (!councilName) throw new Error('Expected a hosted council');
    expect(councilName).toMatch(/^[0-9a-f]{6}$/);
    expect(result.structuredContent).toEqual({ ok: true, councilName, memberName: 'default-name', role: 'default-role' });
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  test('uses a custom identity and detected pane metadata', async () => {
    process.env.TMUX = '/tmp/tmux';
    process.env.TMUX_PANE = '%7';

    const result = await create({ memberName: 'lead', role: 'coordinator' });

    expect(result.structuredContent).toMatchObject({ ok: true, memberName: 'lead', role: 'coordinator' });
    expect(self()).toMatchObject({ name: 'lead', role: 'coordinator', mux: 'tmux', paneId: '%7' });
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  test('rejects when already connected without dropping the council', async () => {
    await create();
    const councilName = state.getCouncilName();
    onConnected.mockClear();

    const result = await create({ memberName: 'other' });

    expect(result.structuredContent).toEqual({ ok: false, error: 'already_connected' });
    expect(state.getCouncilName()).toBe(councilName);
    expect(state.getSelfName()).toBe('default-name');
    expect(onConnected).not.toHaveBeenCalled();
  });

  test.each(['', '   ', 'lead agent', 'x'.repeat(65)])('rejects invalid member name %j', async memberName => {
    const result = await create({ memberName });
    expect(result.structuredContent).toEqual({ ok: false, error: 'invalid_member_name' });
    expect(state.isConnected()).toBe(false);
    expect(onConnected).not.toHaveBeenCalled();
  });

  test('does not replace a recovering council', async () => {
    spyOn(state, 'getCouncilName').mockReturnValue('recovering');
    const start = spyOn(state, 'createCouncil');
    expect((await create()).structuredContent).toEqual({ ok: false, error: 'already_connected' });
    expect(start).not.toHaveBeenCalled();
  });

  test('only one concurrent call starts a council', async () => {
    const [first, second] = await Promise.all([create({ memberName: 'first' }), create({ memberName: 'second' })]);
    expect(first.structuredContent).toMatchObject({ ok: true, memberName: 'first' });
    expect(second.structuredContent).toEqual({ ok: false, error: 'create_in_progress' });
    expect(state.getSelfName()).toBe('first');
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  test('stays disconnected when name generation is exhausted', async () => {
    const conflict = spyOn(state, 'findLiveCouncilConflict').mockResolvedValue('taken');

    const result = await create();

    expect(result.structuredContent).toEqual({ ok: false, error: 'name_unavailable' });
    expect(conflict).toHaveBeenCalledTimes(5);
    expect(state.isConnected()).toBe(false);
    expect(onConnected).not.toHaveBeenCalled();
  });
});
