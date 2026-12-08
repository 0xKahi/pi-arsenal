import { describe, expect, test } from 'bun:test';
import {
  type ChatMsg,
  type P2pIdentity,
  P2pIdentitySchema,
  type P2pMessage,
  safeParseP2pMessage,
  type WelcomeMsg,
} from '../../../src/extensions/p2p-council/protocol.types.ts';

const managedIdentity: P2pIdentity = {
  name: 'reviewer',
  role: 'reviews PRs',
  harness: 'claude',
  variant: 'sonnet',
  lineage: ['host-a', 'client-a'],
  paneId: '%2',
  mux: 'tmux',
};

const geminiIdentity: P2pIdentity = { name: 'advisor', harness: 'gemini', model: 'gemini-3-pro' };

const welcome: WelcomeMsg = {
  type: 'welcome',
  assignedName: 'client-a-2',
  host: { name: 'host-a', model: 'claude-sonnet-4-5' },
  clients: [{ name: 'client-a', model: 'gpt-5.6-sol' }],
  statuses: {
    'host-a': { kind: 'idle', since: 1 },
    'client-a': { kind: 'tool', toolName: 'bash', since: 2 },
  },
};

const chat: ChatMsg = { type: 'chat', from: 'client-a', to: 'host-a', content: 'hello' };

const validMessages: P2pMessage[] = [
  { type: 'register', name: 'client-a', context: { tokens: null, contextWindow: 10 } },
  welcome,
  { type: 'member_joined', identity: { name: 'client-a', description: 'description', cwd: '/tmp' } },
  { type: 'member_joined', identity: managedIdentity, role: 'reviews PRs' },
  { type: 'member_joined', identity: geminiIdentity },
  { type: 'member_left', name: 'client-a' },
  chat,
  { type: 'prompt_request', id: 'id', from: 'client-a', to: 'host-a', prompt: 'question' },
  { type: 'prompt_response', id: 'id', from: 'host-a', to: 'client-a', response: 'answer', error: 'optional' },
  { type: 'status_update', name: 'client-a', status: { kind: 'tool', toolName: 'bash', since: 2 }, context: null },
  { type: 'error', message: 'error message' },
  { type: 'peek' },
  { type: 'peek_response', councilName: 'team-a', host: { name: 'host-a' }, clients: [managedIdentity], statuses: {} },
  {
    type: 'manage_request',
    id: 'add-1',
    action: 'add',
    members: [{ name: 'reviewer', harness: 'claude', role: 'reviews PRs', cwd: '/tmp/reviewer', variant: 'sonnet' }, { name: 'writer' }],
    callerPaneId: 'pane-a',
    callerMux: 'rex',
    callerCwd: '/tmp',
  },
  { type: 'manage_request', id: 'add-2', action: 'add', members: [{ name: 'writer', harness: 'pi' }] },
  { type: 'manage_request', id: 'add-3', action: 'add', members: [{ name: 'advisor', harness: 'gemini' }] },
  { type: 'manage_request', id: 'kick-1', action: 'kick', members: [{ name: 'writer' }] },
  {
    type: 'manage_response',
    id: 'add-1',
    action: 'add',
    results: [
      { name: 'reviewer', ok: true, harness: 'claude', variant: 'sonnet', role: 'reviews PRs', cwd: '/tmp/reviewer', paneId: '%2' },
      { name: 'writer', ok: false, error: 'Failed to launch' },
    ],
  },
  { type: 'manage_response', id: 'kick-1', action: 'kick', results: [{ name: 'writer', ok: true }] },
];

describe('p2p wire protocol', () => {
  test('validates every message type', () => {
    for (const message of validMessages) {
      expect(safeParseP2pMessage(JSON.stringify(message))).toEqual(message);
    }
  });

  test('rejects invalid names, statuses, fields, and unknown types', () => {
    const invalidMessages = [
      { type: 'register', name: '' },
      { type: 'register', name: 'two words' },
      { type: 'member_left', name: 'two\twords' },
      { ...welcome, statuses: { 'host-a': { kind: 'bogus', since: 1 } } },
      { ...chat, content: 4 },
      { type: 'prompt_request', id: 'id', from: 'a', to: 'b', prompt: 42 },
      { type: 'status_update', name: 'a', status: { kind: 'idle', since: 'now' } },
      { type: 'unknown', value: true },
    ];
    for (const message of invalidMessages) expect(safeParseP2pMessage(JSON.stringify(message))).toBeUndefined();
  });

  test('validates identity metadata and allows legacy identities without a harness', () => {
    expect(P2pIdentitySchema.parse(managedIdentity)).toEqual(managedIdentity);
    expect(P2pIdentitySchema.parse(geminiIdentity)).toEqual(geminiIdentity);
    expect(P2pIdentitySchema.parse({ name: 'legacy', description: 'reviews PRs' })).toEqual({ name: 'legacy', description: 'reviews PRs' });

    for (const fields of [{ role: 1 }, { harness: 'unknown' }, { mux: 'screen' }, { lineage: [123] }, { variant: false }, { paneId: 2 }]) {
      expect(P2pIdentitySchema.safeParse({ name: 'reviewer', ...fields }).success).toBe(false);
    }
  });

  test('rejects malformed management RPCs and member events', () => {
    const invalidMessages = [
      { type: 'manage_request', id: 'id', action: 'remove', members: [{ name: 'reviewer' }] },
      { type: 'manage_request', action: 'add', members: [{ name: 'reviewer' }] },
      { type: 'manage_request', id: 'id', action: 'add', members: [{ name: 'reviewer', harness: 'unknown' }] },
      { type: 'manage_request', id: 'id', action: 'add', members: [{ name: 'reviewer' }], callerMux: 'screen' },
      { type: 'manage_request', id: 'id', action: 'kick', members: [{ name: 'two words' }] },
      { type: 'manage_response', id: 'id', action: 'remove', results: [] },
      { type: 'manage_response', id: 'id', action: 'kick', results: [{ name: 'reviewer', ok: 'true' }] },
      { type: 'manage_response', id: 'id', action: 'add', results: [{ name: 'reviewer', ok: true, paneId: 2 }] },
      { type: 'member_joined', identity: managedIdentity, role: false },
    ];
    for (const message of invalidMessages) expect(safeParseP2pMessage(JSON.stringify(message))).toBeUndefined();
  });

  test('rejects retired membership notices', () => {
    for (const event of ['joined', 'kicked']) {
      expect(safeParseP2pMessage(JSON.stringify({ type: 'membership_notice', event, member: 'reviewer' }))).toBeUndefined();
    }
  });

  test('strips the retired chat delivery flag', () => {
    expect(safeParseP2pMessage(JSON.stringify({ ...chat, triggerTurn: false }))).toEqual(chat);
  });

  test('accepts peek responses for council names containing spaces', () => {
    expect(
      safeParseP2pMessage(JSON.stringify({ type: 'peek_response', councilName: 'my council', host: { name: 'host-a' }, clients: [], statuses: {} })),
    ).toMatchObject({ type: 'peek_response', councilName: 'my council' });
  });

  test('strips unknown fields before returning validated messages', () => {
    expect(safeParseP2pMessage(JSON.stringify({ type: 'register', name: 'client-a', extra: true }))).toEqual({
      type: 'register',
      name: 'client-a',
    });
    expect(safeParseP2pMessage(JSON.stringify({ ...welcome, extra: true, host: { name: 'host-a', extra: true } }))).toEqual({
      ...welcome,
      host: { name: 'host-a' },
    });
  });
});
