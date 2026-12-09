import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { MemberRoleLayer, type MemberRoleLayerOptions } from '../../../../src/extensions/p2p-council/modal/member-role-layer.ts';
import { createModalVim, type ModalVim } from '../../../../src/libs/mini-vim.ts';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support.ts';

const ENTER = '\r';

describe('MemberRoleLayer', () => {
  let isolated: ReturnType<typeof withIsolatedVimConfig>;
  let vim: ModalVim;
  let layer: MemberRoleLayer;

  function makeLayer(defaultRole: string, onSubmit: MemberRoleLayerOptions['onSubmit']) {
    const theme = miniVimTestTheme;
    const { tui } = createFakeVimTui();
    vim = createModalVim({ tui, theme, cwd: isolated.cwd });
    let cancellations = 0;
    let accepted = 0;
    layer = new MemberRoleLayer({
      theme,
      tui,
      vim,
      defaultRole,
      onSubmit,
      onAccepted: () => accepted++,
      onCancel: () => cancellations++,
    });
    return { cancellations: () => cancellations, accepted: () => accepted };
  }

  beforeEach(() => {
    isolated = withIsolatedVimConfig();
  });

  afterEach(() => {
    layer.dispose();
    vim.disposeAll();
    isolated.restore();
  });

  test('prefills a multiline role in insert mode and submits it trimmed', async () => {
    const submitted: string[] = [];
    const outcome = makeLayer('  Planner\nReview scope  ', role => {
      submitted.push(role);
      return { success: true };
    });
    const rendered = layer.render(60, undefined).join('\n');
    expect(rendered).toContain('Planner');
    expect(rendered).toContain('Review scope');
    expect(layer.hints()).toContainEqual(['Esc', 'Normal']);

    layer.handleInput(ENTER);
    await Bun.sleep(0);
    expect(submitted).toEqual(['Planner\nReview scope']);
    expect(outcome.accepted()).toBe(1);
  });

  test.each(['', '   '])('submits %j as an empty role', async initialText => {
    const submitted: string[] = [];
    const outcome = makeLayer(initialText, role => {
      submitted.push(role);
      return { success: true };
    });
    layer.handleInput(ENTER);
    await Bun.sleep(0);
    expect(submitted).toEqual(['']);
    expect(outcome.accepted()).toBe(1);
  });

  test('first Esc switches modes, second Esc cancels', () => {
    const outcome = makeLayer('Planner', () => ({ success: true }));
    expect(layer.handleEscape()).toBe(true);
    expect(layer.hints()).toContainEqual(['Esc', 'Back']);
    expect(outcome.cancellations()).toBe(0);
    expect(layer.handleEscape()).toBe(true);
    expect(outcome.cancellations()).toBe(1);
  });

  test('guards async submit and shows a failure without losing the role', async () => {
    const pending = Promise.withResolvers<{ success: false; error: string }>();
    const submitted: string[] = [];
    const outcome = makeLayer('Planner', role => {
      submitted.push(role);
      return pending.promise;
    });
    layer.handleInput(ENTER);
    layer.handleInput('x');
    layer.handleInput(ENTER);
    expect(layer.render(60, undefined).join('\n')).toContain('Connecting...');
    expect(submitted).toEqual(['Planner']);

    pending.resolve({ success: false, error: 'Connection failed' });
    await Bun.sleep(0);
    expect(outcome.accepted()).toBe(0);
    expect(layer.render(60, undefined).join('\n')).toContain('Connection failed');
    expect(layer.render(60, undefined).join('\n')).toContain('Planner');
    layer.handleInput('x');
    expect(layer.render(60, undefined).join('\n')).not.toContain('Connection failed');
  });
});
