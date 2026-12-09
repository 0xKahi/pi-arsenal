import { timingSafeEqual } from 'node:crypto';
import type { WebSocket } from 'ws';
import { type P2pIdentity, type P2pMessage, type P2pStatus, type StatusUpdateMsg, safeParseP2pMessage } from '../protocol.types.ts';

export type RoutedMessage = Extract<P2pMessage, { type: 'chat' | 'prompt_request' | 'prompt_response' }>;
export type Notify = (message: string, level: 'info' | 'warning' | 'error') => void;

export class MemberRoster {
  readonly identities = new Map<string, P2pIdentity>();
  readonly statuses = new Map<string, P2pStatus>();

  reset(): void {
    this.identities.clear();
    this.statuses.clear();
  }

  remove(name: string): void {
    this.identities.delete(name);
    this.statuses.delete(name);
  }

  updateStatus(name: string, msg: StatusUpdateMsg): void {
    this.statuses.set(name, msg.status);
    const identity = this.identities.get(name);
    if (!identity) return;
    if (msg.model !== undefined) identity.model = msg.model;
    if (msg.context !== undefined) identity.context = msg.context ?? undefined;
  }

  snapshot(excludeName?: string): { clients: P2pIdentity[]; statuses: Record<string, P2pStatus> } {
    return {
      clients: [...this.identities.values()].filter(identity => identity.name !== excludeName),
      statuses: Object.fromEntries([...this.statuses].filter(([name]) => name !== excludeName)),
    };
  }
}

export function tokenMatches(supplied: string | null, expected: string): boolean {
  if (supplied === null) return false;
  const left = Buffer.from(supplied);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function sendMessage(socket: WebSocket, message: P2pMessage): void {
  socket.send(JSON.stringify(message));
}

export function closeSocket(socket: WebSocket): void {
  try {
    socket.close();
  } catch {
    // Best-effort transport shutdown.
  }
}

/** A first-frame request/response exchange. Install any persistent handlers in onResponse. */
export function socketHandshake<K extends P2pMessage['type']>(
  socket: WebSocket,
  request: () => P2pMessage,
  expected: K,
  timeoutMs: number,
  onResponse?: (message: Extract<P2pMessage, { type: K }>) => void,
): Promise<{ success: true; message: Extract<P2pMessage, { type: K }> } | { success: false; error: string }> {
  type Response = Extract<P2pMessage, { type: K }>;
  return new Promise(resolve => {
    let settled = false;
    const finish = (response?: Response, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off('open', onOpen);
      socket.off('message', onMessage);
      socket.off('close', onClose);
      if (response) {
        onResponse?.(response);
        resolve({ success: true, message: response });
      } else {
        closeSocket(socket);
        resolve({ success: false, error: error ?? 'connection failed' });
      }
    };
    const onOpen = () => sendMessage(socket, request());
    const onMessage = (raw: import('ws').RawData) => {
      const msg = safeParseP2pMessage(raw.toString());
      if (msg?.type !== expected) finish(undefined, `invalid ${expected} handshake`);
      else finish(msg as Response);
    };
    const onClose = () => finish(undefined, `connection closed before ${expected}`);
    const timer = setTimeout(() => finish(undefined, `${expected} handshake timed out`), timeoutMs);
    timer.unref?.();
    socket.once('open', onOpen);
    socket.on('message', onMessage);
    socket.once('close', onClose);
    // Keep an error listener even after the exchange: closing a connecting socket can emit one.
    socket.on('error', () => finish());
  });
}
