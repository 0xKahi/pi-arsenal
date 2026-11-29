import { describe, expect, test } from 'bun:test';
import { AskNavigationScheme } from '../../../src/extensions/ask-user/ui/ask-navigation';

describe('AskNavigationScheme', () => {
  test.each([
    ['Up', '\x1b[A', 'step-back'],
    ['Down', '\x1b[B', 'step-forward'],
    ['k', 'k', 'step-back'],
    ['j', 'j', 'step-forward'],
    ['G', 'G', 'last'],
    ['Ctrl+U', '\x15', 'page-back'],
    ['Ctrl+D', '\x04', 'page-forward'],
    ['Enter', '\r', 'confirm'],
    ['Esc', '\x1b', 'dismiss'],
    ['q', 'q', 'dismiss'],
    ['Ctrl+C', '\x03', 'dismiss'],
  ] as const)('maps %s', (_key, data, action) => {
    expect(new AskNavigationScheme().consume(data)).toEqual({ handled: true, action });
  });

  test('gg jumps to the first item', () => {
    const scheme = new AskNavigationScheme();
    expect(scheme.consume('g')).toEqual({ handled: true });
    expect(scheme.consume('g')).toEqual({ handled: true, action: 'first' });
  });

  test('Ctrl+J and Ctrl+K are not navigation keys', () => {
    const scheme = new AskNavigationScheme();
    expect(scheme.consume('\x0b').action).toBeUndefined();
    expect(scheme.consume('\x1b[106;5u').action).toBeUndefined();
    expect(scheme.consume('\x1b[107;5u').action).toBeUndefined();
  });

  test('leaves form command keys unhandled for the active tab', () => {
    const scheme = new AskNavigationScheme();
    for (const key of ['n', 'N', 'd', ' ', '1']) expect(scheme.consume(key)).toEqual({ handled: false });
  });

  test('advertises the shared Vim hints', () => {
    const scheme = new AskNavigationScheme();
    expect(scheme.hints()[0]).toEqual(['↑↓/jk', 'Navigate']);
    expect(scheme.hints('Scroll')[0]).toEqual(['↑↓/jk', 'Scroll']);
  });
});
