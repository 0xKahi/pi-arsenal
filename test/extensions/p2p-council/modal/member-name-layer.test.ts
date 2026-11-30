import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { MEMBER_NAME_MAX_LENGTH } from '../../../../src/extensions/p2p-council/constants';
import { MemberNameLayer, type MemberNameSubmitResult } from '../../../../src/extensions/p2p-council/modal/member-name-layer';
import { createModalVim, type ModalVim } from '../../../../src/libs/mini-vim';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support';

const ENTER = '\r';
let isolated: ReturnType<typeof withIsolatedVimConfig>;
const factories: ModalVim[] = [];

function makeLayer(
  defaultName: string,
  onSubmit: (name: string) => Promise<MemberNameSubmitResult> = async () => ({ success: true }),
): { layer: MemberNameLayer; accepted: () => number } {
  let acceptedCount = 0;
  const { tui } = createFakeVimTui();
  const vim = createModalVim({ tui, theme: miniVimTestTheme, cwd: isolated.cwd });
  factories.push(vim);
  const layer = new MemberNameLayer(miniVimTestTheme, tui, vim, defaultName, 'Your Member Name', onSubmit, () => {
    acceptedCount++;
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

  test('opens in insert mode, prefills the default name, and hints at switching modes', () => {
    const { layer } = makeLayer('fixer');
    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).toContain('I fixer');
    expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
  });

  test('consumes Esc only to leave insert mode, ignores q in normal mode, and submits with Enter', async () => {
    const submitted: string[] = [];
    const { layer, accepted } = makeLayer('fixer', async name => {
      submitted.push(name);
      return { success: true };
    });

    expect(layer.handleEscape()).toBe(true);
    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).toContain('N fixer');
    expect(layer.hints()).toContainEqual(['Esc', 'Back']);
    layer.handleInput('q');
    expect(layer.handleEscape()).toBe(false);
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(submitted).toEqual(['fixer']);
    expect(accepted()).toBe(1);
  });

  test('ignores edits and repeated submissions while connecting', async () => {
    const pending = Promise.withResolvers<MemberNameSubmitResult>();
    const submitted: string[] = [];
    const { layer, accepted } = makeLayer('fixer', name => {
      submitted.push(name);
      return pending.promise;
    });

    layer.handleInput(ENTER);
    expect(layer.render(40, undefined).join('\n')).toContain('Connecting...');
    layer.handleInput('x');
    layer.handleInput(ENTER);
    expect(submitted).toEqual(['fixer']);
    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).toContain('I fixer');
    expect(Bun.stripANSI(layer.render(40, undefined).join('\n'))).not.toContain('fixerx');

    pending.resolve({ success: true });
    await Bun.sleep(0);
    expect(accepted()).toBe(1);
  });

  test('places the caret at the end of the prefill so typing appends', async () => {
    const submitted: string[] = [];
    const { layer } = makeLayer('fixer', async name => {
      submitted.push(name);
      return { success: true };
    });

    layer.handleInput('-');
    layer.handleInput('u');
    layer.handleInput('i');
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(submitted).toEqual(['fixer-ui']);
  });

  test('submits the unmodified default when Enter is pressed immediately', async () => {
    const submitted: string[] = [];
    const { layer, accepted } = makeLayer('fixer', async name => {
      submitted.push(name);
      return { success: true };
    });

    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(submitted).toEqual(['fixer']);
    expect(accepted()).toBe(1);
  });

  test('rejects an empty name without submitting', async () => {
    let calls = 0;
    const { layer, accepted } = makeLayer('ab', async () => {
      calls++;
      return { success: true };
    });

    layer.handleInput('\x7f');
    layer.handleInput('\x7f');
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(calls).toBe(0);
    expect(accepted()).toBe(0);
    expect(layer.render(40, undefined).join('\n')).toContain('Member name is required.');
  });

  test('rejects a name containing whitespace without submitting', async () => {
    let calls = 0;
    const { layer, accepted } = makeLayer('fix', async () => {
      calls++;
      return { success: true };
    });

    layer.handleInput(' ');
    layer.handleInput('e');
    layer.handleInput('r');
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(calls).toBe(0);
    expect(accepted()).toBe(0);
    expect(layer.render(40, undefined).join('\n')).toContain('Member name cannot contain spaces.');
  });

  test('rejects names longer than the supported member-name limit', async () => {
    let calls = 0;
    const { layer, accepted } = makeLayer('a', async () => {
      calls++;
      return { success: true };
    });

    for (const char of 'x'.repeat(MEMBER_NAME_MAX_LENGTH)) layer.handleInput(char);
    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(calls).toBe(0);
    expect(accepted()).toBe(0);
    expect(layer.render(80, undefined).join('\n')).toContain('Member name must be 64 characters or fewer.');
  });

  test('accepts a colliding name without warning - the host deduplicates', async () => {
    const submitted: string[] = [];
    const { layer, accepted } = makeLayer('fixer', async name => {
      submitted.push(name);
      return { success: true };
    });

    layer.handleInput(ENTER);
    await Bun.sleep(0);

    expect(submitted).toEqual(['fixer']);
    expect(accepted()).toBe(1);
    expect(layer.render(40, undefined).join('\n')).not.toContain('taken');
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

  test('treats vim navigation letters as text input', async () => {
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
