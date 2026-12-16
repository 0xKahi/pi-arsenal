import { describe, expect, mock, test } from 'bun:test';
import { WebSocket } from 'ws';
import type { P2pIdentity } from '../../../src/extensions/p2p-council/protocol.types.ts';
import type { CouncilRegistry } from '../../../src/extensions/p2p-council/registry.util.ts';
import { MemberRoster } from '../../../src/extensions/p2p-council/state/connection-helpers.ts';
import { ExternalMemberManager } from '../../../src/extensions/p2p-council/state/external-member-manager.ts';
import { PiMemberSpawner } from '../../../src/extensions/p2p-council/state/pi-member-spawner.ts';
import { TerminalMux } from '../../../src/extensions/p2p-council/terminal-mux.ts';

const session = { name: 'council', port: 1234, token: 'token' };
const caller = { mux: 'tmux', paneId: '%0' } as const;

function setupRebalance(failJoin = false) {
  const mux = new TerminalMux();
  const resize = mock(async (_opts: Parameters<TerminalMux['equalizePanes']>[0]) => {});
  mux.equalizePanes = resize;
  mux.isPaneAlive = async () => true;
  mux.closePane = async () => {};
  const panes = new PiMemberSpawner(
    mux,
    100,
    () => 'host',
    () => [],
    () => true,
  );
  panes.restorePanes(['a', 'b'].map(name => ({ name, mux: 'tmux', paneId: name })));
  mux.splitPane = async ({ command }) => {
    const name = command[4] ?? 'worker';
    if (failJoin) panes.cancelJoins();
    else if (command[0] === 'pi') panes.claimRegistration({ readyState: WebSocket.OPEN } as WebSocket, { name }, () => {});
    return { paneId: command[0] === 'pi' ? name : 'external' };
  };
  const external = new ExternalMemberManager({
    registry: { findMcpConfig: () => undefined, writeMcpConfig: async () => '' } as unknown as CouncilRegistry,
    panes,
    roster: new MemberRoster(),
    cwd: process.cwd(),
    externalReadyTimeoutMs: 0,
    memberIdentity: name => ({ name }),
    session: () => session,
    isHosting: () => true,
    announceJoined: () => {
      if (failJoin) throw new Error('join failed');
    },
    announceRemoved: name => panes.forgetPane(name),
    closeMemberSocket: () => {},
    resolveCodexDefaults: () => ({ model: 'test' }),
  });
  const spawnPi = (name: string) => panes.spawn(name, undefined, undefined, 'default', undefined, { name: 'host' }, caller, session, () => true);
  const spawnExternal = () =>
    external.spawn(
      {
        name: 'external',
        harness: 'codex',
        caller: 'host',
        callerPaneId: '%0',
        mux: 'tmux',
        variant: 'default',
        lineage: ['host'],
      },
      session,
      () => true,
    );
  const drain = () => panes.enqueueSpawn(undefined, () => {});
  return { mux, panes, resize, external, spawnPi, spawnExternal, drain };
}

describe('member pane rebalancing', () => {
  test('a Pi batch resizes once in spawn order', async () => {
    const { spawnPi, resize, drain } = setupRebalance();
    const results = await Promise.all(['c', 'd'].map(spawnPi));
    expect(results.every(r => r.success)).toBe(true);
    await drain();
    expect(resize.mock.calls).toEqual([[{ mux: 'tmux', direction: 'below', paneIds: ['a', 'b', 'c', 'd'] }]]);
  });

  test('external add and kick survive resize errors and exclude the departed pane', async () => {
    const { external, spawnExternal, resize, drain } = setupRebalance();
    resize.mockImplementation(async () => {
      throw new Error('resize');
    });
    expect((await spawnExternal()).success).toBe(true);
    await drain();
    expect((await external.kick('external', 'host', session)).ok).toBe(true);
    await drain();
    expect(resize.mock.calls.map(([opts]) => opts.paneIds)).toEqual([
      ['a', 'b', 'external'],
      ['a', 'b'],
    ]);
  });

  test('removal during a resize schedules another pass', async () => {
    const { panes, resize, drain } = setupRebalance();
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    resize.mockImplementationOnce(async () => {
      started.resolve();
      await finish.promise;
    });
    panes.recordPane('c', { mux: 'tmux', paneId: 'c' });
    await started.promise;
    panes.forgetPane('b');
    finish.resolve();
    await drain();
    expect(resize.mock.calls.map(([opts]) => opts.paneIds)).toEqual([
      ['a', 'b', 'c'],
      ['a', 'c'],
    ]);
  });

  test('external restore and reset do not resize', async () => {
    const { external, resize, drain } = setupRebalance();
    external.restore(session, [{ identity: { name: 'worker', harness: 'claude', mux: 'tmux', paneId: 'worker' } }]);
    await drain();
    expect(resize).not.toHaveBeenCalled();
    external.reset();
    await drain();
    expect(resize).not.toHaveBeenCalled();
  });

  for (const kind of ['pi', 'external']) {
    test(`failed ${kind} spawn waits for close before resizing survivors`, async () => {
      const { mux, resize, drain, spawnPi, spawnExternal } = setupRebalance(true);
      const closing = Promise.withResolvers<void>();
      const closed = Promise.withResolvers<void>();
      mux.closePane = async () => {
        closing.resolve();
        await closed.promise;
      };
      const result = kind === 'pi' ? spawnPi('c') : spawnExternal();
      await closing.promise;
      await drain();
      expect(resize).not.toHaveBeenCalled();
      closed.resolve();
      expect((await result).success).toBe(false);
      await drain();
      expect(resize.mock.calls.map(([opts]) => opts.paneIds)).toEqual([['a', 'b']]);
    });
  }
});

describe('PiMemberSpawner preset forwarding', () => {
  test.each([undefined, 'default', 'member-only', '@lineup', '--lineup'])('forwards %p as one equals-form argument', async multiversePreset => {
    const mux = new TerminalMux();
    const spawner = new PiMemberSpawner(mux, 100, () => 'host', () => [], () => true);
    const split = mock(async (_options: Parameters<TerminalMux['splitPane']>[0]) => {
      spawner.cancelJoins();
      return { paneId: '%1' };
    });
    mux.splitPane = split;
    mux.closePane = mock(async () => {});
    const variant = { provider: 'test-provider', modelId: 'test-model', reasoning: 'high' as const, multiversePreset };
    await spawner.spawn('worker', 'review', '/member-only-workspace', 'reviewer', variant,
      { name: 'host' } as P2pIdentity, { mux: 'tmux', paneId: '%0' },
      { name: 'council', port: 1234, token: 'token' }, () => true);
    expect(split.mock.calls[0]?.[0]).toMatchObject({
      cwd: '/member-only-workspace',
      command: ['pi', '--council', 'council', '--council-member-name', 'worker',
        '--council-member-role', 'review', '--provider', 'test-provider', '--model', 'test-model',
        '--thinking', 'high', ...(multiversePreset === undefined ? [] : [`--multiversePreset=${multiversePreset}`])],
    });
  });

  test('built-in default omits model, reasoning and preset flags', async () => {
    const mux = new TerminalMux();
    const spawner = new PiMemberSpawner(mux, 100, () => 'host', () => [], () => true);
    const split = mock(async (_options: Parameters<TerminalMux['splitPane']>[0]) => {
      spawner.cancelJoins();
      return { paneId: '%1' };
    });
    mux.splitPane = split;
    mux.closePane = mock(async () => {});
    await spawner.spawn('worker', undefined, undefined, 'default', undefined,
      { name: 'host' } as P2pIdentity, { mux: 'tmux', paneId: '%0' },
      { name: 'council', port: 1234, token: 'token' }, () => true);
    expect(split.mock.calls[0]?.[0].command).toEqual(['pi', '--council', 'council', '--council-member-name', 'worker']);
  });
});
