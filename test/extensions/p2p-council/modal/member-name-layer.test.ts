import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { MEMBER_NAME_MAX_LENGTH } from '../../../../src/extensions/p2p-council/constants';
import { MemberNameLayer } from '../../../../src/extensions/p2p-council/modal/member-name-layer';
import type { SubmitResult } from '../../../../src/extensions/p2p-council/modal/text-field-layer';
import { createModalVim, type ModalVim } from '../../../../src/libs/mini-vim';
import { createFakeVimTui, miniVimTestTheme, mouse, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support';

const ENTER = '\r';
let isolated: ReturnType<typeof withIsolatedVimConfig>;
const factories: ModalVim[] = [];

function makeLayer(
  defaultName: string,
  onSubmit: (name: string) => Promise<SubmitResult> = async () => ({ success: true }),
): { layer: MemberNameLayer; accepted: () => number } {
  let acceptedCount = 0;
  const { tui } = createFakeVimTui();
  const vim = createModalVim({ tui, theme: miniVimTestTheme, cwd: isolated.cwd });
  factories.push(vim);
  const layer = new MemberNameLayer({
    theme: miniVimTestTheme,
    tui,
    vim,
    defaultName,
    heading: 'Your Member Name',
    onSubmit,
    onAccepted: () => {
      acceptedCount++;
    },
  });
  return { layer, accepted: () => acceptedCount };
}

describe('MemberNameLayer', () => {
  beforeEach(() => {
    isolated = withIsolatedVimConfig();
  });

  afterEach(() => {
    for (const vim of factories.splice(0)) vim.disposeAll();
    isolated.restore();
  });

  test('prefills in insert mode, then Esc switches to normal mode without submitting', async () => {
    const submitted: string[] = [];
    const { layer, accepted } = makeLayer('fixer', async name => {
      submitted.push(name);
      return { success: true };
    });

    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).toContain('I fixer');
    expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
    expect(layer.handleEscape()).toBe(true);
    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).toContain('N fixer');
    expect(layer.hints()).toContainEqual(['Esc', 'Back']);
    layer.handleInput('q');
    expect(layer.handleEscape()).toBe(false);
    expect(submitted).toEqual([]);
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(submitted).toEqual(['fixer']);
    expect(accepted()).toBe(1);
  });

  test('ignores edits and repeated submissions while connecting', async () => {
    const pending = Promise.withResolvers<SubmitResult>();
    const submitted: string[] = [];
    const { layer, accepted } = makeLayer('fixer', name => {
      submitted.push(name);
      return pending.promise;
    });

    layer.handleInput(ENTER);
    expect(layer.render(40, undefined).join('\n')).toMatch(/connecting/i);
    expect(accepted()).toBe(0);
    layer.handleInput('x');
    layer.handleInput(ENTER);
    expect(submitted).toEqual(['fixer']);
    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).not.toContain('fixerx');

    pending.resolve({ success: true });
    await Bun.sleep(0);
    expect(accepted()).toBe(1);
  });

  test.each([
    { kind: 'empty', prefill: 'ab', keys: '\x7f\x7f', hint: /required/i },
    { kind: 'contains whitespace', prefill: 'fix', keys: ' er', hint: /spaces|whitespace/i },
    {
      kind: 'exceeds the length limit',
      prefill: 'a',
      keys: 'x'.repeat(MEMBER_NAME_MAX_LENGTH),
      hint: new RegExp(String(MEMBER_NAME_MAX_LENGTH)),
    },
  ])('rejects an invalid name ($kind) without submitting', async ({ prefill, keys, hint }) => {
    let calls = 0;
    const { layer, accepted } = makeLayer(prefill, async () => {
      calls++;
      return { success: true };
    });

    for (const key of keys) layer.handleInput(key);
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(calls).toBe(0);
    expect(accepted()).toBe(0);
    expect(Bun.stripANSI(layer.render(80, undefined).join('\n'))).toMatch(hint);
  });

  test('surfaces a submit failure and does not report acceptance', async () => {
    const { layer, accepted } = makeLayer('fixer', async () => ({ success: false, error: 'connection failed' }));

    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(accepted()).toBe(0);
    expect(layer.render(40, undefined).join('\n')).toContain('connection failed');
    layer.handleInput('\x1b[A');
    expect(layer.render(40, undefined).join('\n')).toContain('connection failed');
    layer.handleInput('x');
    expect(layer.render(40, undefined).join('\n')).not.toContain('connection failed');
  });

  test('unlocks the field for retry if submission rejects', async () => {
    let attempts = 0;
    const { layer, accepted } = makeLayer('fixer', async () => {
      if (++attempts === 1) throw new Error('connection interrupted');
      return { success: true };
    });

    layer.handleInput(ENTER);
    await Bun.sleep(0);
    expect(layer.render(60, undefined).join('\n')).toContain('connection interrupted');
    expect(accepted()).toBe(0);

    layer.handleInput(ENTER);
    await Bun.sleep(0);
    expect(accepted()).toBe(1);
  });

  test('appends vim navigation letters at the end of the prefill', async () => {
    const submitted: string[] = [];
    const { layer } = makeLayer('a', async name => {
      submitted.push(name);
      return { success: true };
    });

    for (const char of ['j', 'k', 'g', 'q']) layer.handleInput(char);
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(submitted).toEqual(['ajkgq']);
  });

  // Rows: heading, blank, input. The input text starts after the two-cell mode prefix.
  const inputRow = 2;
  const textStart = 2;

  function click(layer: MemberNameLayer, x: number, y = inputRow, clickCount = 1): void {
    layer.handleMouse(mouse('press', x, y, clickCount));
    layer.handleMouse(mouse('release', x, y, clickCount));
    layer.handleMouse(mouse('click', x, y, clickCount));
  }

  async function submittedName(act: (layer: MemberNameLayer) => void, height?: number): Promise<string[]> {
    const submitted: string[] = [];
    const { layer } = makeLayer('fixer', async name => {
      submitted.push(name);
      return { success: true };
    });
    layer.render(40, height);
    act(layer);
    layer.handleInput(ENTER);
    await Bun.sleep(0);
    return submitted;
  }

  test('places the caret on the clicked character', async () => {
    const submitted = await submittedName(layer => {
      click(layer, textStart + 'fixer'.indexOf('x'));
      layer.handleInput('_');
    });

    expect(submitted).toEqual(['fi_xer']);
  });

  test('selects the whole name on triple-click so c replaces it', async () => {
    const submitted = await submittedName(layer => {
      for (const clickCount of [1, 2, 3]) click(layer, textStart + 1, inputRow, clickCount);
      for (const key of 'cteam-a') layer.handleInput(key);
    });

    expect(submitted).toEqual(['team-a']);
  });

  test('ignores a press outside the input', async () => {
    const submitted = await submittedName(layer => {
      for (const row of [0, inputRow - 1, inputRow + 1]) click(layer, textStart, row);
      layer.handleInput('_');
    });

    expect(submitted).toEqual(['fixer_']);
  });

  test('ignores a click while busy', async () => {
    const pending = Promise.withResolvers<SubmitResult>();
    const { layer } = makeLayer('fixer', () => pending.promise);
    layer.render(40, undefined);
    layer.handleInput(ENTER);
    const before = layer.render(40, undefined);

    expect(layer.handleMouse(mouse('press', textStart, inputRow, 1))).toBeUndefined();
    expect(layer.handleMouse(mouse('drag', textStart + 3, inputRow))).toBeUndefined();
    expect(layer.render(40, undefined)).toEqual(before);

    pending.resolve({ success: true });
    await Bun.sleep(0);
  });

  test('has no hit region when too short to show the input', async () => {
    const submitted = await submittedName(layer => {
      expect(layer.handleMouse(mouse('press', textStart, inputRow, 1))).toBeUndefined();
      layer.handleInput('_');
    }, inputRow);

    expect(submitted).toEqual(['fixer_']);
  });

  test('describes Esc as returning to normal mode after a drag selection', () => {
    const { layer } = makeLayer('fixer');
    layer.render(40, undefined);

    layer.handleMouse(mouse('press', textStart, inputRow, 1));
    layer.handleMouse(mouse('drag', textStart + 3, inputRow));
    layer.handleMouse(mouse('release', textStart + 3, inputRow));

    expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
    expect(layer.handleEscape()).toBe(true);
    expect(layer.hints()).toContainEqual(['Esc', 'Back']);
  });
});
