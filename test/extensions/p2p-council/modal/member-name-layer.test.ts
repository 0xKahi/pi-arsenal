import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { MEMBER_NAME_MAX_LENGTH } from '../../../../src/extensions/p2p-council/constants';
import { MemberNameLayer } from '../../../../src/extensions/p2p-council/modal/member-name-layer';
import type { SubmitResult } from '../../../../src/extensions/p2p-council/modal/text-field-layer';
import { createModalVim, type ModalVim } from '../../../../src/libs/mini-vim';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support';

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
});
