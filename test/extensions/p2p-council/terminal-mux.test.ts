import { describe, expect, mock, spyOn, test } from 'bun:test';
import * as childProcess from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectTerminalMux, type MuxType, snapPlacement, TerminalMux } from '../../../src/extensions/p2p-council/terminal-mux.ts';

function setup(stdout = '') {
  const run = mock(async (_command: MuxType, _args: string[]) => ({ stdout }));
  return { run, mux: new TerminalMux(run) };
}

describe('equalizePanes', () => {
  for (const backend of ['rex', 'tmux'] as const) {
    test(`${backend} skips zero or one pane`, async () => {
      const { mux, run } = setup();
      for (const paneIds of [[], ['a']]) await mux.equalizePanes({ mux: backend, paneIds, direction: 'below' });
      expect(run).not.toHaveBeenCalled();
    });
  }

  for (const direction of ['right', 'below'] as const) {
    for (const ratios of [[0.5], [1 / 3, 0.5], [0.25, 1 / 3, 0.5]]) {
      test(`rex ${direction} sizes ${ratios.length + 1} panes even if a pair fails`, async () => {
        const { mux, run } = setup();
        run.mockRejectedValueOnce(new Error('moved'));
        const paneIds = ['a', 'b', 'c', 'd'].slice(0, ratios.length + 1);
        await mux.equalizePanes({ mux: 'rex', paneIds, direction });
        expect(run.mock.calls).toEqual(
          ratios.map((ratio, i) => [
            'rex',
            [
              'api',
              'call',
              '-s',
              'a',
              'session.resize_pane',
              JSON.stringify({
                direction: direction === 'right' ? 'horizontal' : 'vertical',
                before_block_id: paneIds[i],
                after_block_id: paneIds[i + 1],
                ratio,
              }),
            ],
          ]),
        );
      });
    }
  }

  for (const [sizes, targets] of [
    [[10, 6], [8]],
    [
      [10, 5, 5],
      [7, 7],
    ],
    [
      [12, 6, 4, 3],
      [7, 6, 6],
    ],
    [[1, 0], []],
  ] as const) {
    test(`tmux sizes ${sizes} excluding caller`, async () => {
      const paneIds = sizes.map((_, i) => '%' + i);
      const { mux, run } = setup(['%99 40', ...sizes.map((h, i) => paneIds[i] + ' ' + h)].join('\n'));
      await mux.equalizePanes({ mux: 'tmux', paneIds, direction: 'below' });
      expect(run.mock.calls).toEqual([
        ['tmux', ['list-panes', '-t', '%0', '-F', '#{pane_id} #{pane_height}']],
        ...targets.map((h, i): [MuxType, string[]] => ['tmux', ['resize-pane', '-t', '%' + i, '-y', String(h)]]),
      ]);
    });
  }
});

describe('detectTerminalMux', () => {
  test('prefers the trimmed rex block over tmux', () => {
    expect(detectTerminalMux({ REX_BLOCK: ' rex-1 ', TMUX: '/tmp/tmux', TMUX_PANE: '%1' })).toEqual({ mux: 'rex', paneId: 'rex-1' });
  });

  test('detects tmux with or without a pane ID', () => {
    expect(detectTerminalMux({ REX_BLOCK: ' ', TMUX: ' /tmp/tmux ', TMUX_PANE: ' %1 ' })).toEqual({ mux: 'tmux', paneId: '%1' });
    expect(detectTerminalMux({ TMUX: '/tmp/tmux' })).toEqual({ mux: 'tmux', paneId: '' });
    expect(detectTerminalMux({ TMUX: '/tmp/tmux', TMUX_PANE: ' ' })).toEqual({ mux: 'tmux', paneId: '' });
  });

  test('does not detect either mux from missing or blank markers', () => {
    expect(detectTerminalMux({})).toBeUndefined();
    expect(detectTerminalMux({ REX_BLOCK: ' ', TMUX: ' ', TMUX_PANE: '%1' })).toBeUndefined();
  });
});

describe('snapPlacement', () => {
  const size = { columns: 200, rows: 50 };
  const full = { block_id: 'caller', rect: [0, 0, 1, 1] as [number, number, number, number] };
  const view = { windows: [{ window_id: 'win', layers: [{ layout: full }] }] };

  test('uses one column and 1.3 rows of a full-window grid', () => {
    expect(snapPlacement('snap-left', 'caller', view, size)).toEqual({ windowId: 'win', bounds: [0.005, 0, 0.4, 0.974] });
  });

  test('matches the caller leaf rather than the layer or another block', () => {
    const layout = { split: { before: { block_id: 'other' }, after: { block_id: 'caller', rect: [0.5, 0.5, 0.5, 0.5] as typeof full.rect } } };
    const splitView = { windows: [{ window_id: 'win', layers: [{ layout }] }] };
    expect(snapPlacement('snap-right', 'caller', splitView, { columns: 100, rows: 25 }).bounds).toEqual([0.595, 0, 0.4, 0.974]);
  });

  test.each([0, -1, NaN, Infinity, 1, 0.5])('falls back for unusable grid dimension %s', invalid => {
    for (const grid of [{ ...size, rows: invalid }, { ...size, columns: invalid }]) {
      expect(snapPlacement('snap-left', 'caller', view, grid).bounds).toEqual([0.005, 0, 0.4, 0.985]);
    }
  });

  test('falls back for missing or invalid pane geometry', () => {
    expect(snapPlacement('snap-right', 'absent', view, size).bounds).toEqual([0.595, 0, 0.4, 0.985]);
    for (const width of [0, -1, NaN, Infinity, 2]) {
      const layout = { block_id: 'caller', rect: [0, 0, width, 1] as typeof full.rect };
      expect(snapPlacement('snap-right', 'caller', { windows: [{ window_id: 'win', layers: [{ layout }] }] }, size).bounds)
        .toEqual([0.595, 0, 0.4, 0.985]);
    }
  });
});

describe('computeSplitTarget', () => {
  test.each(['snap-left', 'snap-right'] as const)('defers %s measurements until creation', layout => {
    const { mux, run } = setup();
    expect(mux.computeSplitTarget({
      mux: 'rex', callerPaneId: 'caller', liveSpawnedPaneIds: [],
      councilLayout: { layout: 'float', float: { width: 0.8, height: 0.6, layout } },
    })).toEqual({ mode: 'snap', callerPaneId: 'caller', layout });
    expect(run).not.toHaveBeenCalled();
  });

  test.each([
    { width: 0.7, height: 0.7, bounds: [0.15, 0.15, 0.7, 0.7] },
    { width: 1, height: 1, bounds: [0, 0, 1, 1] },
    { width: 0.8, height: 0.4, bounds: [0.1, 0.3, 0.8, 0.4] },
    { width: 0.9999999, height: 0.0000001, bounds: [0, 0.5, 0.9999999, 0.0000001] },
  ])('centers the first Rex floating member at $width x $height', ({ width, height, bounds }) => {
    const { mux, run } = setup();
    const target = mux.computeSplitTarget({
      mux: 'rex', callerPaneId: 'caller', liveSpawnedPaneIds: [],
      councilLayout: { layout: 'float', float: { width, height, layout: 'vertical' } },
    });
    expect(target).toEqual({ mode: 'float', callerPaneId: 'caller', bounds: [...bounds] });
    if (target.mode !== 'float') throw new Error('Expected floating target');
    const [x, y, w, h] = target.bounds;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + w).toBeLessThanOrEqual(1);
    expect(y + h).toBeLessThanOrEqual(1);
    expect(run).not.toHaveBeenCalled();
  });

  test.each(['vertical', 'horizontal'] as const)('splits subsequent floating members using %s layout', layout => {
    const { mux } = setup();
    expect(mux.computeSplitTarget({
      mux: 'rex', callerPaneId: 'caller', liveSpawnedPaneIds: ['first', 'last'],
      councilLayout: { layout: 'float', float: { width: 0.7, height: 0.7, layout } },
    })).toEqual({ targetPaneId: 'last', direction: layout === 'vertical' ? 'right' : 'below' });
  });

  test.each([
    { mux: 'rex' as const, layout: 'default' as const },
    { mux: 'tmux' as const, layout: 'float' as const },
    { mux: undefined, layout: 'float' as const },
  ])('keeps tiled targets for mux=$mux and layout=$layout', ({ mux: muxType, layout }) => {
    const { mux } = setup();
    const opts = { mux: muxType, callerPaneId: 'caller', councilLayout: { layout, float: { width: 0.7, height: 0.7, layout: 'vertical' as const } } };
    expect(mux.computeSplitTarget({ ...opts, liveSpawnedPaneIds: [] })).toEqual({ targetPaneId: 'caller', direction: 'right' });
    expect(mux.computeSplitTarget({ ...opts, liveSpawnedPaneIds: ['first', 'last'] })).toEqual({ targetPaneId: 'last', direction: 'below' });
  });

  test.each(['snap-left', 'snap-right'] as const)('uses only tiled tmux commands for %s', async layout => {
    const { mux, run } = setup('%3');
    const councilLayout = { layout: 'float', float: { width: 0.8, height: 0.6, layout } } as const;
    for (const liveSpawnedPaneIds of [[], ['%1', '%2']]) {
      const target = mux.computeSplitTarget({ mux: 'tmux', callerPaneId: '%0', liveSpawnedPaneIds, councilLayout });
      await mux.splitPane({ ...target, mux: 'tmux', command: ['pi'] });
    }
    expect(run.mock.calls).toEqual([
      ['tmux', ['split-window', '-h', '-d', '-t', '%0', '-P', '-F', '#{pane_id}', 'pi']],
      ['tmux', ['split-window', '-v', '-d', '-t', '%2', '-P', '-F', '#{pane_id}', 'pi']],
    ]);
  });

  test('splits to the right of the caller when no spawned panes are live', () => {
    const { mux, run } = setup();
    expect(mux.computeSplitTarget({ callerPaneId: 'caller', liveSpawnedPaneIds: [] })).toEqual({ targetPaneId: 'caller', direction: 'right' });
    expect(run).not.toHaveBeenCalled();
  });

  test('splits below the last live pane after middle or tail panes are removed', () => {
    const { mux } = setup();
    for (const liveSpawnedPaneIds of [['first', 'middle', 'last'], ['first', 'last']]) {
      expect(mux.computeSplitTarget({ callerPaneId: 'caller', liveSpawnedPaneIds })).toEqual({ targetPaneId: 'last', direction: 'below' });
    }
    expect(mux.computeSplitTarget({ callerPaneId: 'caller', liveSpawnedPaneIds: ['first'] })).toEqual({ targetPaneId: 'first', direction: 'below' });
  });
});

test('default runner passes a 15-second timeout to execFile', async () => {
  const execFile = spyOn(childProcess, 'execFile').mockImplementationOnce((() => {
    throw new Error('stop before launching tmux');
  }) as unknown as typeof childProcess.execFile);
  try {
    await expect(new TerminalMux().closePane({ mux: 'tmux', paneId: '%1' })).rejects.toThrow('stop before launching tmux');
    expect(execFile).toHaveBeenCalledWith('tmux', ['kill-pane', '-t', '%1'], { timeout: 15_000 }, expect.any(Function));
  } finally {
    execFile.mockRestore();
  }
});

describe('splitPane', () => {
  test.each(['snap-left', 'snap-right'] as const)('creates %s in the caller window with shell options and no focus', async layout => {
    const { mux, run } = setup('{"block_ids":["member"]}');
    const view = { windows: [
      { window_id: 'other', layers: [] },
      { window_id: 'win', layers: [{ layout: { block_id: 'caller', rect: [0, 0, 0.5, 1] } }] },
    ] };
    run.mockResolvedValueOnce({ stdout: JSON.stringify(view) }).mockResolvedValueOnce({ stdout: '{"columns":50,"rows":50}' });
    const options = { command: ['pi', '--flag'], cwd: '/work', env: { KEY: 'value' } };
    expect(await mux.splitPane({ mux: 'rex', mode: 'snap', layout, callerPaneId: 'caller', ...options })).toEqual({ paneId: 'member' });
    expect(run.mock.calls).toEqual([
      ['rex', ['api', 'call', '-s', 'caller', 'session.view', '{}']],
      ['rex', ['block', 'call', '-b', 'caller', 'size']],
      ['rex', ['api', 'call', '-s', 'caller', 'session.new_layer', JSON.stringify({
        bounds: [layout === 'snap-left' ? 0.01 : 0.59, 0, 0.4, 0.974], focus: false, window_id: 'win',
        layout: { block: { flavor: 'com.superlogical.terminal.shell', options } },
      })]],
    ]);
  });

  test('skips malformed windows and layers and accepts rounded split edges', async () => {
    const { mux, run } = setup('{"block_ids":["member"]}');
    const layout = { block_id: 'caller', rect: [0.6666667, 0.6666667, 0.33333334, 0.33333334] };
    const windows = [{}, { layers: {} }, { window_id: 'win', layers: [null, { layout }] }];
    run.mockResolvedValueOnce({ stdout: JSON.stringify({ windows }) }).mockResolvedValueOnce({ stdout: '{"columns":30,"rows":10}' });
    await mux.splitPane({ mux: 'rex', mode: 'snap', layout: 'snap-left', callerPaneId: 'caller', command: ['pi'] });
    const payload = JSON.parse(run.mock.calls[2]![1][5]!);
    expect(payload.window_id).toBe('win');
    expect(payload.bounds[0]).toBeCloseTo(0.33333334 / 30, 8);
    expect(payload.bounds[3]).toBeCloseTo(1 - 1.3 * 0.33333334 / 10, 8);
  });

  test('snap lookup failures use fallback margins and inspection without masking creation errors', async () => {
    const { mux, run } = setup();
    run.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ stdout: 'invalid' })
      .mockResolvedValueOnce({ stdout: '{"block":{"window_id":"win"}}' }).mockRejectedValueOnce(new Error('creation failed'));
    await expect(mux.splitPane({ mux: 'rex', mode: 'snap', layout: 'snap-right', callerPaneId: 'caller', command: ['pi'] }))
      .rejects.toThrow('creation failed');
    expect(run.mock.calls[2]).toEqual(['rex', ['block', 'inspect', 'caller', '--json']]);
    expect(JSON.parse(run.mock.calls[3]![1][5]!)).toMatchObject({ bounds: [0.595, 0, 0.4, 0.985], window_id: 'win', focus: false });
  });

  test('Rex floating panes resolve the caller window and forward shell options', async () => {
    const { mux, run } = setup('{"block_ids":[" float-1 ","float-2"]}');
    run.mockResolvedValueOnce({ stdout: '{"block":{"window_id":"window-1"}}' });
    expect(await mux.splitPane({
      mux: 'rex', mode: 'float', callerPaneId: 'caller', bounds: [0.15, 0.15, 0.7, 0.7],
      command: ['pi', 'hello world'], cwd: '/work dir', env: { MESSAGE: 'a b', EMPTY: '' },
    })).toEqual({ paneId: 'float-1' });
    expect(run.mock.calls).toEqual([
      ['rex', ['block', 'inspect', 'caller', '--json']],
      ['rex', ['api', 'call', '-s', 'caller', 'session.new_layer', JSON.stringify({
        bounds: [0.15, 0.15, 0.7, 0.7], focus: false, window_id: 'window-1',
        layout: { block: { flavor: 'com.superlogical.terminal.shell', options: {
          command: ['pi', 'hello world'], cwd: '/work dir', env: { MESSAGE: 'a b', EMPTY: '' },
        } } },
      })]],
    ]);
  });

  test.each(['failure', 'not JSON', 'null', '{}', '{"block":{}}', '{"block":{"window_id":""}}', '{"block":{"window_id":"   "}}', '{"block":{"window_id":42}}'])(
    'floating panes omit unresolved window_id and absent shell options: %s', async inspectResult => {
      for (const env of [undefined, {}]) {
        const { mux, run } = setup('{"block_ids":["float-1"]}');
        if (inspectResult === 'failure') run.mockRejectedValueOnce(new Error('inspect failed'));
        else run.mockResolvedValueOnce({ stdout: inspectResult });
        await mux.splitPane({ mux: 'rex', mode: 'float', callerPaneId: 'caller', bounds: [0, 0, 1, 1], command: ['pi'], env });
        expect(run.mock.calls[0]).toEqual(['rex', ['block', 'inspect', 'caller', '--json']]);
        expect(run.mock.calls[1]).toEqual(['rex', ['api', 'call', '-s', 'caller', 'session.new_layer', JSON.stringify({
          bounds: [0, 0, 1, 1], focus: false,
          layout: { block: { flavor: 'com.superlogical.terminal.shell', options: { command: ['pi'] } } },
        })]]);
      }
    },
  );

  test('floating panes reject malformed session.new_layer JSON', async () => {
    const { mux, run } = setup('not JSON');
    run.mockResolvedValueOnce({ stdout: '{}' });
    await expect(mux.splitPane({ mux: 'rex', mode: 'float', callerPaneId: 'caller', bounds: [0, 0, 1, 1], command: ['pi'] }))
      .rejects.toThrow('rex session.new_layer returned invalid JSON');
  });

  test.each(['null', '{}', '{"block_ids":"float-1"}', '{"block_ids":[]}', '{"block_ids":[2]}', '{"block_ids":[""]}', '{"block_ids":[" ","float-1"]}'])(
    'floating panes reject missing or invalid first block ID: %s', async stdout => {
      const { mux, run } = setup(stdout);
      run.mockResolvedValueOnce({ stdout: '{}' });
      await expect(mux.splitPane({ mux: 'rex', mode: 'float', callerPaneId: 'caller', bounds: [0, 0, 1, 1], command: ['pi'] }))
        .rejects.toThrow('rex session.new_layer returned no pane ID');
    },
  );

  test('tmux rejects floating panes without running a command', async () => {
    const { mux, run } = setup();
    await expect(mux.splitPane({ mux: 'tmux', mode: 'float', callerPaneId: '%1', bounds: [0, 0, 1, 1], command: ['pi'] }))
      .rejects.toThrow('Floating pane layout is only supported in rex');
    expect(run).not.toHaveBeenCalled();
  });

  test('rex passes cwd and the pane environment and parses the first block ID', async () => {
    const { mux, run } = setup('{"block_ids":["block-2","block-3"]}\n');
    expect(
      await mux.splitPane({
        mux: 'rex',
        targetPaneId: 'block-1',
        direction: 'right',
        cwd: '/work dir',
        command: ['pi', 'hello world'],
        env: { MESSAGE: 'a b', EMPTY: '' },
      }),
    ).toEqual({ paneId: 'block-2' });
    expect(run.mock.calls).toEqual([
      [
        'rex',
        ['split', '-b', 'block-1', '--split=right', '--focus=false', '-c', '/work dir', '--json', '--', 'env', 'MESSAGE=a b', 'EMPTY=', 'pi', 'hello world'],
      ],
    ]);
  });

  test('rex omits unset options and can split below', async () => {
    const { mux, run } = setup('{"block_ids":["block-2"]}');
    await mux.splitPane({ mux: 'rex', targetPaneId: 'block-1', direction: 'below', command: ['pi'] });
    expect(run.mock.calls).toEqual([['rex', ['split', '-b', 'block-1', '--split=below', '--focus=false', '--json', '--', 'pi']]]);
  });

  test('tmux passes cwd and the pane environment and trims stdout', async () => {
    const { mux, run } = setup(' %2\n');
    expect(
      await mux.splitPane({
        mux: 'tmux',
        targetPaneId: '%1',
        direction: 'right',
        cwd: '/work dir',
        command: ['pi', 'hello world'],
        env: { MESSAGE: 'a b', EMPTY: '' },
      }),
    ).toEqual({ paneId: '%2' });
    expect(run.mock.calls).toEqual([
      [
        'tmux',
        ['split-window', '-h', '-d', '-t', '%1', '-P', '-F', '#{pane_id}', '-c', '/work dir', '-e', 'MESSAGE=a b', '-e', 'EMPTY=', 'pi', 'hello world'],
      ],
    ]);
  });

  test('tmux omits the default target and can split below', async () => {
    const { mux, run } = setup('%2');
    await mux.splitPane({ mux: 'tmux', targetPaneId: '', direction: 'below', command: ['pi'] });
    expect(run.mock.calls).toEqual([['tmux', ['split-window', '-v', '-d', '-P', '-F', '#{pane_id}', 'pi']]]);
  });

  test('rex rejects malformed JSON', async () => {
    const { mux } = setup('not JSON');
    await expect(mux.splitPane({ mux: 'rex', targetPaneId: 'block-1', direction: 'right', command: ['pi'] })).rejects.toThrow('invalid JSON');
  });

  test.each(['null', '{}', '{"block_ids":"block-2"}', '{"block_ids":[]}', '{"block_ids":[2]}', '{"block_ids":[" ","block-2"]}'])(
    'rex rejects missing or invalid first block ID: %s',
    async stdout => {
      const { mux } = setup(stdout);
      await expect(mux.splitPane({ mux: 'rex', targetPaneId: 'block-1', direction: 'right', command: ['pi'] })).rejects.toThrow('no pane ID');
    },
  );

  test('tmux rejects blank stdout', async () => {
    const { mux } = setup(' \n');
    await expect(mux.splitPane({ mux: 'tmux', targetPaneId: '%1', direction: 'right', command: ['pi'] })).rejects.toThrow('no pane ID');
  });
});

const cases: { type: MuxType; paneId: string; closeArgs: string[]; inspectArgs: string[]; aliveStdout: string; deadStdout: string }[] = [
  {
    type: 'rex',
    paneId: 'block-1',
    closeArgs: ['block', 'close', 'block-1'],
    inspectArgs: ['block', 'call', '-b', 'block-1', 'process'],
    aliveStdout: JSON.stringify({ child: { pid: 42 }, last_exit: null }),
    deadStdout: JSON.stringify({ child: null, last_exit: { exit_code: 1 } }),
  },
  {
    type: 'tmux',
    paneId: '%1',
    closeArgs: ['kill-pane', '-t', '%1'],
    inspectArgs: ['display-message', '-p', '-t', '%1', '#{pane_id}:#{pane_dead}'],
    aliveStdout: ' %1:0\n',
    deadStdout: '%1:1\n',
  },
];

function sendCalls(type: MuxType, paneId: string, payload: string): [MuxType, string[]][] {
  return type === 'rex'
    ? [['rex', ['send', '--submit', '-b', paneId, payload]]]
    : [
        ['tmux', ['send-keys', '-t', paneId, '-l', '--', payload]],
        ['tmux', ['send-keys', '-t', paneId, 'Enter']],
      ];
}

for (const { type, paneId, closeArgs, inspectArgs, aliveStdout, deadStdout } of cases) {
  describe(type, () => {
    test('splitPane propagates command failures', async () => {
      const { mux, run } = setup();
      run.mockRejectedValueOnce(new Error('split failed'));
      await expect(mux.splitPane({ mux: type, targetPaneId: paneId, direction: 'right', command: ['pi'] })).rejects.toThrow('split failed');
    });

    test('sendText sends single-line text up to 1500 characters inline', async () => {
      const { mux, run } = setup();
      const text = 'x'.repeat(1500);
      const onSpillFile = mock();
      await mux.sendText({ mux: type, paneId, text, onSpillFile });
      expect(onSpillFile).not.toHaveBeenCalled();
      expect(run.mock.calls).toEqual(sendCalls(type, paneId, text));
    });

    test.each([
      { kind: 'multiline', text: 'first line\nsecond line' },
      { kind: 'large', text: 'x'.repeat(1501) },
    ])('sendText reports a private spill file for $kind text before sending', async ({ text }) => {
      const { mux, run } = setup();
      const spillDir = await mkdtemp(join(tmpdir(), 'terminal-mux-test-'));
      try {
        const onSpillFile = mock((filePath: string) => {
          expect(readFileSync(filePath, 'utf8')).toBe(text);
          expect(run).not.toHaveBeenCalled();
        });
        await mux.sendText({ mux: type, paneId, text, spillDir, onSpillFile });
        const files = await readdir(spillDir);
        expect(files).toHaveLength(1);
        const [file] = files;
        if (!file) throw new Error('Expected a spill file');
        expect(file).toMatch(/^p2p-msg-.+\.txt$/);
        const filePath = join(spillDir, file);
        expect(onSpillFile.mock.calls).toEqual([[filePath]]);
        expect(await readFile(filePath, 'utf8')).toBe(text);
        expect((await stat(filePath)).mode & 0o777).toBe(0o600);
        expect(run.mock.calls).toEqual(sendCalls(type, paneId, `Read and respond to the council message saved at ${filePath}`));
      } finally {
        await rm(spillDir, { recursive: true, force: true });
      }
    });

    test('closePane targets the specified pane', async () => {
      const { mux, run } = setup();
      await mux.closePane({ mux: type, paneId });
      expect(run.mock.calls).toEqual([[type, closeArgs]]);
    });

    test('isPaneAlive checks that the pane has a running process and handles dead panes or nonzero exit', async () => {
      const { mux, run } = setup(aliveStdout);
      expect(await mux.isPaneAlive({ mux: type, paneId })).toBe(true);
      expect(run.mock.calls).toEqual([[type, inspectArgs]]);
      run.mockResolvedValueOnce({ stdout: deadStdout });
      expect(await mux.isPaneAlive({ mux: type, paneId })).toBe(false);
      run.mockRejectedValueOnce(new Error('pane not found'));
      expect(await mux.isPaneAlive({ mux: type, paneId })).toBe(false);
    });
  });
}

test('tmux sends literal text and Enter in separate invocations so TUIs submit reliably', async () => {
  const { mux, run } = setup();
  const text = '-n a;b;';
  await mux.sendText({ mux: 'tmux', paneId: '%1', text });
  expect(run.mock.calls).toEqual([
    ['tmux', ['send-keys', '-t', '%1', '-l', '--', text]],
    ['tmux', ['send-keys', '-t', '%1', 'Enter']],
  ]);
});

test('delays Codex Enter until after the tmux paste burst', async () => {
  const { mux, run } = setup();
  const sent = mux.sendText({ mux: 'tmux', paneId: '%1', text: 'hello', tmuxSubmitDelayMs: 50 });
  await Promise.resolve();
  expect(run).toHaveBeenCalledTimes(1);
  await sent;
  expect(run.mock.calls[1]).toEqual(['tmux', ['send-keys', '-t', '%1', 'Enter']]);
});

test('isPaneAlive rejects empty paneId without invoking mux commands', async () => {
  for (const muxType of ['rex', 'tmux'] as const) {
    const { mux, run } = setup();
    expect(await mux.isPaneAlive({ mux: muxType, paneId: '' })).toBe(false);
    expect(run).not.toHaveBeenCalled();
  }
});

test('tmux isPaneAlive rejects blank output, dead panes, and a different pane ID', async () => {
  for (const stdout of [' \n', '%1:1\n', '%2:0\n']) {
    const { mux } = setup(stdout);
    expect(await mux.isPaneAlive({ mux: 'tmux', paneId: '%1' })).toBe(false);
  }
});
