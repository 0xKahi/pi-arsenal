import { describe, expect, it } from 'bun:test';
import { buildSpawnRows, SpawnResultComponent } from '../../src/extensions/multiverse/tools/spawn/spawn-result.component.ts';
import { ChatResultComponent } from '../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import { SPINNER_FRAMES, SPINNER_INTERVAL_MS, spinnerFrame, STATUS_SYMBOLS, treeConnector, treeContinuation } from '../../src/libs/tui-glyphs.ts';
import { childInteraction } from '../extensions/multiverse/interaction-fixture.ts';

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };

describe('shared TUI glyphs', () => {
  it('is the one source both tools render their symbols from', () => {
    const chat = new ChatResultComponent(theme, () => {});
    chat.update(
      { kind: 'batch', entries: [{ to: 'alpha', wait: true, harness: 'pi', state: 'success', reply: 'ok' }], omitted: 0 },
      [{ to: 'alpha', message: 'x', wait: true }],
      false,
      false,
    );
    const spawn = new SpawnResultComponent(theme, () => {});
    spawn.update({
      rows: buildSpawnRows({
        args: {
          context: 'c',
          tasks: [
            { action: 'create', agent: 'fixer', task: 'x' },
            { action: 'create', agent: 'reviewer', task: 'y' },
          ],
        },
        details: { version: 1, kind: 'spawn', interactions: [childInteraction({ taskIndex: 0, status: 'success' })] },
      }),
      expanded: false,
    });

    const chatOutput = chat.render(80).join('\n');
    const spawnOutput = spawn.render(80).join('\n');
    chat.dispose();
    spawn.dispose();

    expect(chatOutput).toContain(treeConnector(true));
    expect(spawnOutput).toContain(treeConnector(true));
    expect(chatOutput).toContain(STATUS_SYMBOLS.success);
    expect(chatOutput).toContain(STATUS_SYMBOLS.replied);
    expect(spawnOutput).toContain(STATUS_SYMBOLS.replied);
    expect(spawnOutput).toContain(STATUS_SYMBOLS.pending);
    // Neither tool declares its own frames or cadence any more.
    expect(SPINNER_INTERVAL_MS).toBe(80);
    expect(SPINNER_FRAMES).toHaveLength(10);
  });

  it('uses plain Unicode only, with no Nerd Font private-use glyphs', () => {
    const glyphs = [
      ...SPINNER_FRAMES,
      ...Object.values(STATUS_SYMBOLS),
      ...[true, false].flatMap(last => [treeConnector(last), treeContinuation(last)]),
    ];

    for (const glyph of glyphs.join('')) {
      const code = glyph.codePointAt(0) ?? 0;
      expect(code).toBeLessThan(0xe000);
    }
  });

  it('wraps spinner frames safely for any tick', () => {
    expect(spinnerFrame(0)).toBe(SPINNER_FRAMES[0] as string);
    expect(spinnerFrame(SPINNER_FRAMES.length)).toBe(SPINNER_FRAMES[0] as string);
    expect(spinnerFrame(-1)).toBe(SPINNER_FRAMES.at(-1) as string);
  });
});
