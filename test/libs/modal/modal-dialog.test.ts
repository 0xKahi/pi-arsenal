import { describe, expect, test } from 'bun:test';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI, TuiMouseEvent } from '@earendil-works/pi-tui';
import {
  BlockListLayer,
  ModalDialog,
  type ModalLayer,
  type ModalTab,
  type ModalTabContext,
  type NavigationAction,
  VimNavigationScheme,
} from '../../../src/libs/modal';

import { mouse } from '../mini-vim-test-support';

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as Theme;

const keybindings = { matches: () => false } as unknown as KeybindingsManager;
const tui = { terminal: { rows: 24 }, requestRender: () => undefined } as unknown as TUI;

function makeTab(actions: NavigationAction[], inputs: string[], onAttach?: (context: ModalTabContext) => void): ModalTab {
  return {
    label: 'Test',
    render: () => ['tab'],
    handleInput: data => inputs.push(data),
    handleNavigation: action => actions.push(action),
    hints: () => [],
    attach: onAttach,
  };
}

class RecordingLayer implements ModalLayer {
  public readonly inputPolicy = 'text-focused' as const;
  public focused = false;
  public readonly inputs: string[] = [];
  public readonly actions: NavigationAction[] = [];

  public render(): string[] {
    return ['layer'];
  }

  public handleInput(data: string): void {
    this.inputs.push(data);
  }

  public handleNavigation(action: NavigationAction): void {
    this.actions.push(action);
  }

  public hints() {
    return [];
  }
}

for (const frame of ['inline', 'none', 'bordered'] as const) {
  test(`routes mouse events relative to visible ${frame} content only`, () => {
    const received: TuiMouseEvent[] = [];
    const result = { capture: true, focus: true };
    const layer = Object.assign(new RecordingLayer(), {
      render: () => Array.from({ length: 20 }, () => 'layer'),
      handleMouse(event: TuiMouseEvent) {
        received.push(event);
        return result;
      },
    });
    let context!: ModalTabContext;
    const tab = makeTab([], [], value => (context = value));
    tab.filterCaption = () => ['search'];
    const notices = ['warning', 'second'];
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [tab],
      frame,
      height: 'fit',
      title: 'Title',
      notices,
      filter: {},
      cancelValue: undefined,
      onComplete() {},
    });
    dialog.render(80);
    expect(dialog.handleMouse(mouse('press', 4, 8))).toBeUndefined();
    context.pushLayer(layer);
    const lines = dialog.render(80);
    const top = lines.findIndex(line => line.includes('layer'));
    const left = frame === 'bordered' ? 1 : 0;
    const width = 80 - left * 2;
    expect(top).toBeGreaterThan(0);
    const press = mouse('press', left + 2, top);
    expect(dialog.handleMouse(press)).toBe(result);
    expect(received.pop()).toEqual({ ...press, x: 2, y: 0, width, height: 1 });
    for (const [x, y] of [
      [left - 1, top],
      [left + width, top],
      [4, top - 1],
      [4, top + 1],
    ] as const) {
      expect(dialog.handleMouse(mouse('press', x, y))).toBeUndefined();
      expect(dialog.handleMouse(mouse('click', x, y))).toBeUndefined();
    }
    expect(received).toHaveLength(0);
    for (const type of ['drag', 'release'] as const) {
      expect(dialog.handleMouse(mouse(type, left - 1, top - 1))).toBe(result);
      expect(received.pop()).toMatchObject({ type, x: -1, y: -1 });
    }
    notices.push('third', 'fourth');
    expect(dialog.render(80).join('\n')).not.toContain('layer');
    expect(dialog.handleMouse(mouse('drag', 4, top))).toBeUndefined();
    context.popLayer();
    expect(dialog.handleMouse(press)).toBeUndefined();
  });
}

test('self-rendered layer hints retain shell order and copy status replaces the row', async () => {
  let context: ModalTabContext | undefined;
  const dialog = new ModalDialog(tui, theme, keybindings, {
    tabs: [makeTab([], [], value => (context = value)), makeTab([], [])],
    navigation: new VimNavigationScheme(),
    cancelValue: undefined,
    onComplete: () => {},
  });
  const layer = new BlockListLayer(theme, {
    title: 'Blocks',
    blocks: ['body'],
    header: () => 'Header',
    body: block => [block],
    onOpen: () => {},
    copy: () => {},
  });
  context?.pushLayer(layer);
  const row = dialog.render(240).find(line => line.includes('y Copy')) ?? '';
  expect(row).toContain('Scroll');
  expect(row).toContain('Tab Switch');
  expect(row).toContain('Esc Back');
  expect(row.indexOf('Scroll')).toBeLessThan(row.indexOf('y Copy'));
  expect(row.indexOf('y Copy')).toBeLessThan(row.indexOf('Tab Switch'));
  expect(row.indexOf('Tab Switch')).toBeLessThan(row.indexOf('Esc Back'));
  expect(layer.hints()).toEqual([['y', 'Copy']]);
  layer.handleInput('y');
  await Promise.resolve();
  const output = dialog.render(240).join('\n');
  expect(output).toContain('Copied 4 characters');
  expect(output).not.toContain('Esc Back');
  layer.dispose();
});

test('frameless dialogs preserve inner content, bracket tabs, and replace dynamic extra hints', () => {
  const options = {
    tabs: [makeTab([], [])], bracketTabs: true,
    extraHints: () => [['x', 'Extra'] as const],
    cancelValue: undefined, onComplete: () => {},
  };
  const inline = new ModalDialog(tui, theme, keybindings, options);
  const bare = new ModalDialog(tui, theme, keybindings, { ...options, frame: 'none' });
  expect(bare.render(100)).toEqual(inline.render(100).slice(1, -1));
  expect(bare.render(100)[0]).toBe('[Test]');
  expect(bare.render(100).join('\n')).toContain('x Extra');
  bare.setExtraHints([['z', 'Replacement']]);
  expect(bare.render(100).join('\n')).toContain('z Replacement');
  bare.setExtraHints(undefined);
  expect(bare.render(100).join('\n')).not.toContain('Replacement');
});

test('resetNavigation clears a pending Vim chord and disposal cleans all retained layers', () => {
  const actions: NavigationAction[] = [];
  let disposals = 0;
  const dialog = new ModalDialog(tui, theme, keybindings, {
    tabs: [0, 1].map(() => makeTab(actions, [], context => context.pushLayer({
      render: () => ['layer'], handleInput: () => {},
      handleNavigation: action => { actions.push(action); }, hints: () => [],
      dispose: () => { disposals++; },
    }))),
    navigation: new VimNavigationScheme(), cancelValue: undefined, onComplete: () => {},
  });
  dialog.handleInput('g');
  dialog.resetNavigation();
  dialog.handleInput('g');
  expect(actions).toEqual([]);
  dialog.dispose();
  dialog.dispose();
  expect(disposals).toBe(2);
});

test('pushLayer after disposal disposes the layer immediately and does not retain it', () => {
  let context: ModalTabContext | undefined;
  const dialog = new ModalDialog(tui, theme, keybindings, {
    tabs: [makeTab([], [], value => (context = value))],
    navigation: new VimNavigationScheme(),
    cancelValue: undefined,
    onComplete: () => {},
  });
  dialog.dispose();
  let disposals = 0;
  context?.pushLayer({
    render: () => ['late'],
    handleInput: () => {},
    handleNavigation: () => {},
    hints: () => [],
    dispose: () => {
      disposals++;
    },
  });
  expect(disposals).toBe(1);
  expect(dialog.render(40).join('\n')).not.toContain('late');
  dialog.dispose();
  expect(disposals).toBe(1);
});

describe('ModalDialog height policies', () => {
  test('fit keeps short inline content natural while half pads to its budget', () => {
    const makeDialog = (height: 'auto' | 'half' | 'fit') =>
      new ModalDialog(tui, theme, keybindings, {
        tabs: [makeTab([], [])],
        height,
        cancelValue: undefined,
        onComplete: () => undefined,
      });

    const autoLines = makeDialog('auto').render(30);
    const fitLines = makeDialog('fit').render(30);
    const halfLines = makeDialog('half').render(30);

    expect(fitLines.length).toBe(autoLines.length);
    expect(halfLines.length).toBe(12);
    expect(fitLines.length).toBeLessThan(halfLines.length);
  });

  test('fit passes the bounded content height and clips long content', () => {
    let receivedHeight: number | undefined;
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [
        {
          ...makeTab([], []),
          render: (_width, height) => {
            receivedHeight = height;
            return Array.from({ length: 20 }, (_, index) => `line-${index}`);
          },
        },
      ],
      height: 'fit',
      cancelValue: undefined,
      onComplete: () => undefined,
    });

    const lines = dialog.render(30);
    expect(receivedHeight).toBe(6);
    expect(lines.length).toBe(12);
    expect(lines.at(-1)).toBe('─'.repeat(30));

    (tui.terminal as { rows: number }).rows = 10;
    expect(dialog.render(30).length).toBe(5);
    (tui.terminal as { rows: number }).rows = 24;
  });

  test('fit preserves natural height and bounds bordered dialogs', () => {
    const short = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [])],
      frame: 'bordered',
      height: 'fit',
      cancelValue: undefined,
      onComplete: () => undefined,
    });
    expect(short.render(30).length).toBe(7);

    const long = new ModalDialog(tui, theme, keybindings, {
      tabs: [{ ...makeTab([], []), render: () => Array.from({ length: 20 }, () => 'long') }],
      frame: 'bordered',
      height: 'fit',
      cancelValue: undefined,
      onComplete: () => undefined,
    });
    const lines = long.render(30);
    expect(lines.length).toBe(12);
    expect(lines[0]).toContain('╭');
    expect(lines.at(-1)).toContain('╰');
  });
});

describe('ModalDialog notices', () => {
  test('defaults to showing notices under the tab strip', () => {
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [])],
      notices: ['Attention'],
      cancelValue: undefined,
      onComplete: () => {},
    });

    expect(dialog.render(80).slice(1, 3)).toEqual(['Test', '⚠ Attention']);
  });

  test('places bottom notices before shell hints or after self-rendered layer hints within the height budget', () => {
    let context: ModalTabContext | undefined;
    let receivedHeight: number | undefined;
    const render = (_width: number, height: number | undefined) => {
      receivedHeight = height;
      return Array.from({ length: 20 }, () => 'Content');
    };
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [{ ...makeTab([], [], value => (context = value)), render }],
      navigation: new VimNavigationScheme(),
      height: 'fit',
      notices: () => ['Attention'],
      noticePlacement: 'bottom',
      cancelValue: undefined,
      onComplete: () => {},
    });

    const tabLines = dialog.render(80);
    expect(receivedHeight).toBe(5);
    expect(tabLines).toHaveLength(12);
    expect(tabLines.at(-3)).toBe('⚠ Attention');
    expect(tabLines.at(-2)).toContain('Esc Close');

    context?.pushLayer({
      ...makeTab([], []),
      rendersHints: true,
      render: (width, height) => [...render(width, height).slice(0, (height ?? 1) - 1), 'Layer hints'],
    });
    const layerLines = dialog.render(80);
    expect(receivedHeight).toBe(6);
    expect(layerLines).toHaveLength(12);
    expect(layerLines.slice(-4, -1)).toEqual(['Layer hints', '', '⚠ Attention']);
  });
});

describe('ModalDialog dismissal requests', () => {
  test('veto keeps the dialog open and does not complete', () => {
    const inputs: string[] = [];
    const completed: string[] = [];
    let requests = 0;
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], inputs)],
      navigation: new VimNavigationScheme(),
      cancelValue: 'closed',
      onDismissRequest: () => {
        requests++;
        return false;
      },
      onComplete: result => completed.push(result),
    });

    dialog.handleInput('\x1b');
    dialog.handleInput('x');
    expect(requests).toBe(1);
    expect(completed).toEqual([]);
    expect(inputs).toEqual(['x']);
  });

  test('allow completes with the cancel value', () => {
    const completed: string[] = [];
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [])],
      navigation: new VimNavigationScheme(),
      cancelValue: 'closed',
      onDismissRequest: () => true,
      onComplete: result => completed.push(result),
    });

    dialog.handleInput('\x1b');
    expect(completed).toEqual(['closed']);
  });

  test('pops an open layer without consulting the hook', () => {
    let requests = 0;
    const completed: string[] = [];
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [], context => context.pushLayer(new RecordingLayer()))],
      navigation: new VimNavigationScheme(),
      cancelValue: 'closed',
      onDismissRequest: () => {
        requests++;
        return true;
      },
      onComplete: result => completed.push(result),
    });

    dialog.handleInput('\x1b');
    expect(dialog.render(30)).toContain('tab');
    expect(requests).toBe(0);
    expect(completed).toEqual([]);
  });
});

describe('ModalDialog tab selection', () => {
  test('wraps in both directions, including deltas larger than the tab count', () => {
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], []), makeTab([], []), makeTab([], [])],
      cancelValue: undefined,
      onComplete: () => {},
    });

    dialog.moveTab(-1);
    expect(dialog.activeIndex).toBe(2);
    dialog.moveTab(1);
    expect(dialog.activeIndex).toBe(0);
    dialog.moveTab(-5);
    expect(dialog.activeIndex).toBe(1);
    dialog.moveTab(5);
    expect(dialog.activeIndex).toBe(0);
  });

  test('blurs the old tab layer and focuses the new tab layer on each switch', () => {
    const first = new RecordingLayer();
    const second = new RecordingLayer();
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [], context => context.pushLayer(first)), makeTab([], [], context => context.pushLayer(second))],
      cancelValue: undefined,
      onComplete: () => {},
    });

    dialog.focused = true;
    expect(first.focused).toBe(true);
    expect(second.focused).toBe(false);
    dialog.selectTab(1);
    expect(first.focused).toBe(false);
    expect(second.focused).toBe(true);
    dialog.moveTab(-1);
    expect(first.focused).toBe(true);
    expect(second.focused).toBe(false);
  });

  test('activates the initial tab after attachment, and activates again only on tab changes', () => {
    const events: string[] = [];
    let initialContext: ModalTabContext | undefined;
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [
        { ...makeTab([], [], () => events.push('attach 0')), onActivate: () => events.push('activate 0') },
        {
          ...makeTab([], [], context => {
            events.push('attach 1');
            initialContext = context;
          }),
          onActivate: () => {
            events.push('activate 1');
            initialContext?.pushLayer(new RecordingLayer());
          },
        },
        { ...makeTab([], [], () => events.push('attach 2')), onActivate: () => events.push('activate 2') },
      ],
      initialTabIndex: 1,
      cancelValue: undefined,
      onComplete: () => {},
    });

    expect(events).toEqual(['attach 0', 'attach 1', 'attach 2', 'activate 1']);
    expect(dialog.render(30)).toContain('layer');
    dialog.handleInput('\x1b'); // Pop the initial editor before using shell tab keys.
    events.length = 0;

    dialog.handleInput('\t');
    dialog.handleInput('\x1b[Z');
    dialog.moveTab(1);
    dialog.selectTab(0);
    dialog.selectTab(0);
    dialog.selectTab(-1);
    dialog.selectTab(3);
    expect(events).toEqual(['activate 2', 'activate 1', 'activate 2', 'activate 0']);
    expect(dialog.activeIndex).toBe(0);
  });
});

describe('ModalDialog layer input routing', () => {
  test('normal layers retain Vim navigation-first behavior', () => {
    const actions: NavigationAction[] = [];
    const inputs: string[] = [];
    const completed: string[] = [];
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab(actions, inputs)],
      navigation: new VimNavigationScheme(),
      cancelValue: 'closed',
      onComplete: result => completed.push(result),
    });

    dialog.handleInput('j');
    dialog.handleInput('k');
    dialog.handleInput('g');
    dialog.handleInput('g');
    dialog.handleInput('q');

    expect(actions).toEqual(['step-forward', 'step-back', 'first']);
    expect(inputs).toEqual([]);
    expect(completed).toEqual(['closed']);
  });

  test('text-focused layers receive Vim letters and Enter raw while Esc pops', () => {
    let context: ModalTabContext | undefined;
    const completed: string[] = [];
    const layer = new RecordingLayer();
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [], value => (context = value))],
      navigation: new VimNavigationScheme(),
      cancelValue: 'closed',
      onComplete: result => completed.push(result),
    });

    context?.pushLayer(layer);
    for (const key of ['j', 'k', 'g', 'q', '\r']) dialog.handleInput(key);
    expect(layer.inputs).toEqual(['j', 'k', 'g', 'q', '\r']);
    expect(layer.actions).toEqual([]);
    expect(completed).toEqual([]);

    dialog.handleInput('\x1b');
    expect(dialog.render(30).join('\n')).toContain('tab');
    expect(completed).toEqual([]);
  });

  test('focus follows active focusable layers across pushes and pops', () => {
    let context: ModalTabContext | undefined;
    const first = new RecordingLayer();
    const second = new RecordingLayer();
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [makeTab([], [], value => (context = value))],
      navigation: new VimNavigationScheme(),
      cancelValue: undefined,
      onComplete: () => undefined,
    });

    dialog.focused = true;
    context?.pushLayer(first);
    expect(first.focused).toBe(true);

    context?.pushLayer(second);
    expect(first.focused).toBe(false);
    expect(second.focused).toBe(true);

    dialog.handleInput('\x1b');
    expect(second.focused).toBe(false);
    expect(first.focused).toBe(true);

    dialog.focused = false;
    expect(first.focused).toBe(false);
  });
});
