import { describe, expect, test } from 'bun:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import {
  formatPeerBatch,
  formatPeerMessage,
  formatRemotePrompt,
  type P2pInboundDetails,
  renderP2pCouncilMessage,
} from '../../../src/extensions/p2p-council/communication-presentation.ts';

const theme = {
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as Theme;

function renderInbound(details: P2pInboundDetails, { expanded = false, width = 40, outputPad = 0 } = {}): readonly string[] {
  return renderP2pCouncilMessage({ content: 'unused model text', details }, { expanded, outputPad }, theme).render(width);
}

function payloads(lines: readonly string[]): string[] {
  return lines.slice(1, -1).map(line => line.slice(1, -1).trimEnd());
}

function expectBoxWidth(lines: readonly string[], width: number, outputPad = 0): void {
  expect(lines.length).toBeGreaterThan(2);
  expect(lines.every(line => visibleWidth(line) === width)).toBe(true);
  expect(lines[0]!.trim()).toMatch(/^╭.*╮$/);
  expect(lines.at(-1)!.trim()).toBe(`╰${'─'.repeat(width - 2 * outputPad - 2)}╯`);
  expect(lines.slice(1, -1).every(line => line.trim().startsWith('│') && line.trim().endsWith('│'))).toBe(true);
}

const batch = (items: P2pInboundDetails['items']): P2pInboundDetails => ({ kind: 'batch', delivery: 'trigger_when_idle', items });
const prompt = (from: string, content: string): P2pInboundDetails => ({
  kind: 'remote_prompt',
  delivery: 'remote_prompt',
  items: [{ from, content }],
});

describe('p2p communication presentation', () => {
  test('model envelopes attribute every sender without visual decoration or content loss', () => {
    const items = [
      { from: 'alpha', content: 'first\nmessage' },
      { from: 'beta', content: 'second message' },
    ];
    expect(formatPeerMessage(items[0]!)).toBe('[Peer message from "alpha"]\n\nfirst\nmessage');
    expect(formatPeerBatch(items.slice(0, 1))).toBe('[Peer batch: 1 message]\n\n[Peer message from "alpha"]\n\nfirst\nmessage');
    expect(formatPeerBatch(items)).toBe(
      '[Peer batch: 2 messages]\n\n[Peer message from "alpha"]\n\nfirst\nmessage\n\n[Peer message from "beta"]\n\nsecond message',
    );
    expect(formatRemotePrompt(items[0]!)).toBe(
      '[Remote prompt from "alpha" — your final reply is returned automatically; do not use p2p_chat to answer]\n\nfirst\nmessage',
    );
  });

  test('ANSI-only lines do not consume preview space or imply overflow', () => {
    const preview = (content: string) => payloads(renderInbound(batch([{ from: 'peer', content }])));
    expect(preview('\x1b[31m\n\n\n\n\nline 1\x1b[0m')).toEqual(preview('line 1'));
    const five = '1\n2\n3\n4\n5';
    expect(preview(`${five}\n\x1b[0m`)).toEqual(preview(five));
  });

  test('collapsed message boxes normalize whitespace and retain blank lines', () => {
    const lines = renderInbound(batch([{ from: 'peer', content: 'one\r\ntwo   three\n\nfour' }]));
    expect(payloads(lines)).toEqual([' ⎸@peer', ' ⎸one', ' ⎸two three', ' ⎸', ' ⎸four']);
  });

  test('batch box shows a plural count and quotes each sender and message in order', () => {
    const lines = renderInbound(
      batch([
        { from: 'alpha', content: 'one' },
        { from: 'beta', content: 'two' },
      ]),
    );
    expectBoxWidth(lines, 40);
    expect(lines[0]).toMatch(/^╭─ p2p-council · 2 messages ─+╮$/);
    expect(payloads(lines)).toEqual([' ⎸@alpha', ' ⎸one', '', ' ⎸@beta', ' ⎸two']);
    expect(lines.join('\n')).not.toContain('unused model text');
  });

  test('remote prompt has a singular title, an awaiting sender header and both vertical borders', () => {
    const lines = renderInbound(prompt('requester', 'do this'), { width: 42, outputPad: 2 });
    expectBoxWidth(lines, 42, 2);
    expect(lines[0]).toMatch(/^  ╭─ p2p-council · 1 message ─+╮  $/);
    expect(lines[1]).toMatch(/^  │ ⎸@requester \[awaiting\] +│  $/);
    expect(lines[2]).toMatch(/^  │ ⎸do this +│  $/);
    expect(renderInbound(batch([{ from: 'alpha', content: 'one' }]))[0]).toMatch(/^╭─ p2p-council · 1 message ─+╮$/);
  });

  test('collapsed batches preview five content rows per sender while expanded batches show each full message', () => {
    const content = 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6';
    const details = batch([
      { from: 'alpha', content },
      { from: 'beta', content },
    ]);
    const preview = [' ⎸line 1', ' ⎸line 2', ' ⎸line 3', ' ⎸line 4', ' ⎸line 5'];
    const collapsed = renderInbound(details);
    const expanded = renderInbound(details, { expanded: true });
    expectBoxWidth(collapsed, 40);
    expectBoxWidth(expanded, 40);
    expect(payloads(collapsed)).toEqual([' ⎸@alpha', ...preview, ' ⎸…', '', ' ⎸@beta', ...preview, ' ⎸…']);
    expect(payloads(expanded)).toEqual([' ⎸@alpha', ...preview, ' ⎸line 6', '', ' ⎸@beta', ...preview, ' ⎸line 6']);
  });

  test('soft wrapping counts visual rows toward the collapsed remote prompt preview', () => {
    const words = ['aaaaaa', 'bbbbbb', 'cccccc', 'dddddd', 'eeeeee', 'ffffff', 'gggggg'];
    const details = prompt('peer', words.join(' '));
    const collapsed = renderInbound(details, { width: 21 });
    const expanded = renderInbound(details, { width: 21, expanded: true });
    expectBoxWidth(collapsed, 21);
    expectBoxWidth(expanded, 21);
    const wrapped = [' ⎸aaaaaa bbbbbb', ' ⎸cccccc dddddd', ' ⎸eeeeee ffffff', ' ⎸gggggg'];
    expect(payloads(collapsed)).toEqual([' ⎸@peer [awaiting]', ...wrapped]);
    expect(payloads(expanded)).toEqual([' ⎸@peer [awaiting]', ...wrapped]);

    const narrower = { width: 15 };
    expect(payloads(renderInbound(details, narrower))).toEqual([' ⎸@peer', ' ⎸[awaiting]', ...words.slice(0, 5).map(word => ` ⎸${word}`), ' ⎸…']);
    expect(payloads(renderInbound(details, { ...narrower, expanded: true }))).toEqual([' ⎸@peer', ' ⎸[awaiting]', ...words.map(word => ` ⎸${word}`)]);
  });

  test('narrow boxes stay aligned when wrapping unbroken or wide Unicode text', () => {
    const word = '界🙂'.repeat(30);
    const details = batch([{ from: 'a-very-long-sender-name', content: `\x1b[31m${word}\x1b[0m` }]);
    for (const width of [8, 12, 20, 40]) {
      const lines = renderInbound(details, { width, expanded: true });
      expectBoxWidth(lines, width);
      const rows = payloads(lines);
      expect(rows.every(line => line.startsWith(' ⎸'))).toBe(true);
      expect(rows.map(line => line.slice(2)).join('')).toBe(`@a-very-long-sender-name${word}`);
    }
    for (const width of [0, 1, 2, 3, 4, 5, 6]) {
      const lines = renderInbound(details, { width, outputPad: 2, expanded: true });
      expect(lines.every(line => visibleWidth(line) === width)).toBe(true);
    }
  });

  test('unrecognized or malformed details fall back to plain text content', () => {
    for (const details of [
      undefined,
      { kind: 'steer', items: [{ from: 'alpha', content: 'ignored' }] },
      { kind: 'membership_notice', member: 'alpha' },
      { kind: 'batch', items: [{ from: 'alpha' }] },
    ]) {
      const lines = renderP2pCouncilMessage(
        { content: [{ type: 'image' }, { type: 'text', text: '\x1b[31mmodel text\x1b[0m' }], details },
        { expanded: false, outputPad: 0 },
        theme,
      ).render(40);
      expect(lines.map(line => line.trimEnd())).toEqual(['model text']);
    }
  });

  test('caches inbound rendering per width until invalidated and slices collapsed previews first', () => {
    const content = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    const component = renderP2pCouncilMessage(
      { content: '', details: { kind: 'batch', delivery: 'trigger_when_idle', items: [{ from: 'a', content }] } },
      { expanded: false, outputPad: 0 },
      theme,
    );
    const first = component.render(40);
    expect(component.render(40)).toBe(first);
    expect(component.render(30)).not.toBe(first);
    expect(component.render(40)).not.toBe(first);
    const again = component.render(40);
    component.invalidate();
    expect(component.render(40)).not.toBe(again);
    expect(component.render(40)).toEqual(first);
    const text = payloads(first).join('\n');
    expect(text).toContain('line 0');
    expect(text).toContain('…');
    expect(text).not.toContain('line 4999');
  });
});
