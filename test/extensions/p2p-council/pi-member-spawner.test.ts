import { describe, expect, mock, test } from 'bun:test';
import type { P2pIdentity } from '../../../src/extensions/p2p-council/protocol.types.ts';
import { PiMemberSpawner } from '../../../src/extensions/p2p-council/state/pi-member-spawner.ts';
import { TerminalMux } from '../../../src/extensions/p2p-council/terminal-mux.ts';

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
