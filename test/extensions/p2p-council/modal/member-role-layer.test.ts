import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { CURSOR_MARKER } from '@earendil-works/pi-tui';
import { MemberRoleLayer, type MemberRoleLayerOptions } from '../../../../src/extensions/p2p-council/modal/member-role-layer.ts';
import { createModalVim, type ModalVim } from '../../../../src/libs/mini-vim.ts';
import { createFakeVimTui, miniVimTestTheme, mouse, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support.ts';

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

  function plain(rows: string[]): string[] {
    return rows.map(row => Bun.stripANSI(row.replaceAll(CURSOR_MARKER, '')));
  }

  function locate(rows: string[], text: string): { x: number; y: number } {
    const lines = plain(rows);
    const y = lines.findIndex(line => line.includes(text));
    expect(y).toBeGreaterThanOrEqual(0);
    return { x: (lines[y] ?? '').indexOf(text), y };
  }

  function gesture(from: { x: number; y: number }, to = from): void {
    layer.handleMouse(mouse('press', from.x, from.y, 1));
    if (to !== from) layer.handleMouse(mouse('drag', to.x, to.y));
    layer.handleMouse(mouse('release', to.x, to.y));
    if (to === from) layer.handleMouse(mouse('click', to.x, to.y, 1));
  }

  async function submitted(values: string[]): Promise<string | undefined> {
    layer.handleInput(ENTER);
    await Bun.sleep(0);
    return values.at(-1);
  }

  function makeMouseLayer(text: string) {
    const values: string[] = [];
    const outcome = makeLayer(text, role => {
      values.push(role);
      return { success: true };
    });
    layer.focused = true;
    return { ...outcome, values };
  }

  test('click places the cursor', async () => {
    const { values } = makeMouseLayer('use MySQL');
    gesture(locate(layer.render(80, undefined), 'MySQL'));
    layer.handleInput('>');
    expect(await submitted(values)).toBe('use >MySQL');
  });

  test('drag selects text', async () => {
    const { values } = makeMouseLayer('use MySQL');
    const rows = layer.render(80, undefined);
    const from = locate(rows, 'MySQL');
    gesture(from, { x: from.x + 4, y: from.y });
    layer.handleInput('c');
    for (const char of 'SQLite') layer.handleInput(char);
    expect(await submitted(values)).toBe('use SQLite');
  });

  test('click in a cropped editor lands on the clicked row without scrolling', async () => {
    const lines = Array.from({ length: 12 }, (_, index) => `line-${index}`);
    const { values } = makeMouseLayer(lines.join('\n'));
    const before = layer.render(80, 8);
    const visible = plain(before).filter(line => line.includes('line-'));
    expect(visible.length).toBeLessThan(lines.length);
    const target = /line-\d+/.exec(visible[0] ?? '')?.[0] ?? '';
    expect(target).not.toBe('');
    gesture(locate(before, target));
    const after = plain(layer.render(80, 8)).filter(line => line.includes('line-'));
    expect(after.map(line => line.trim())).toEqual(visible.map(line => line.trim()));
    layer.handleInput('>');
    expect(await submitted(values)).toBe(lines.join('\n').replace(`${target}\n`, `>${target}\n`));
  });

  test('ignores the mouse while connecting', async () => {
    const pending = Promise.withResolvers<{ success: true }>();
    const outcome = makeLayer('use MySQL', () => pending.promise);
    layer.focused = true;
    const from = locate(layer.render(80, undefined), 'MySQL');
    layer.handleInput(ENTER);
    const before = layer.render(80, undefined);
    for (const event of [mouse('press', from.x, from.y, 1), mouse('drag', from.x + 4, from.y), mouse('release', from.x + 4, from.y)]) {
      expect(layer.handleMouse(event)).toBeUndefined();
    }
    expect(layer.render(80, undefined)).toEqual(before);
    pending.resolve({ success: true });
    await pending.promise;
    expect(outcome.accepted()).toBe(1);
  });

  test('visual mode hints Normal and Esc clears the selection without cancelling', () => {
    const { cancellations } = makeMouseLayer('use MySQL');
    const from = locate(layer.render(80, undefined), 'MySQL');
    gesture(from, { x: from.x + 4, y: from.y });
    expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
    expect(layer.handleEscape()).toBe(true);
    expect(layer.hints()).toContainEqual(['Esc', 'Back']);
    expect(cancellations()).toBe(0);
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
