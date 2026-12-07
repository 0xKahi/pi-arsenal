import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_BODY_BYTES = 1024 * 1024;

const TOOLS = [
  {
    name: 'p2p_ls',
    description: 'List connected council members and their roles and working directories.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'p2p_send',
    description: 'Send a message to another connected council member.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient name from p2p_ls.' },
        message: { type: 'string', description: 'Message to deliver.' },
        triggerTurn: {
          type: 'boolean',
          default: true,
          description: 'Whether to start an agent turn on the receiver once it is idle (default: true). Set false to notify without starting a turn.',
        },
      },
      required: ['to', 'message'],
      additionalProperties: false,
    },
  },
];

export interface CouncilMcpHandlers {
  authenticateMember: (bearerToken: string) => string | undefined;
  onMemberReady?: (memberName: string, method: string) => void;
  onListMembers: (callerName: string) => string | Promise<string>;
  onSendMessage: (
    callerName: string,
    args: { to: string; message: string; triggerTurn?: boolean },
  ) => { text: string; isError?: boolean } | Promise<{ text: string; isError?: boolean }>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Serve one independent JSON-RPC request; no MCP session or SSE stream is created. */
export async function handleCouncilMcpRequest(req: IncomingMessage, res: ServerResponse, handlers: CouncilMcpHandlers): Promise<void> {
  if (req.headers.origin !== undefined) {
    sendJson(res, 403, { error: 'Origin headers are not allowed' });
    return;
  }
  const url = URL.parse(req.url ?? '/', 'http://127.0.0.1');
  if (url?.pathname !== '/mcp') {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Only POST is supported' });
    return;
  }
  const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  const caller = bearer && handlers.authenticateMember(bearer);
  if (!bearer || !caller) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    sendJson(res, 401, { error: 'Invalid or missing Bearer token' });
    return;
  }
  if (url.searchParams.getAll('member').some(member => member !== caller)) {
    sendJson(res, 403, { error: 'Token does not match requested member' });
    return;
  }

  let rpc: unknown;
  try {
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
      res.setHeader('Connection', 'close');
      sendJson(res, 413, { error: 'Request body too large' });
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    // On overflow, leave the socket open long enough to send the 413 response.
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        res.setHeader('Connection', 'close');
        sendJson(res, 413, { error: 'Request body too large' });
        return;
      }
      chunks.push(chunk);
    }
    rpc = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
  } catch {
    if (!res.destroyed) sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }

  if (handlers.authenticateMember(bearer) !== caller) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    sendJson(res, 401, { error: 'Invalid or missing Bearer token' });
    return;
  }
  if (
    !isRecord(rpc) ||
    rpc.jsonrpc !== '2.0' ||
    typeof rpc.method !== 'string' ||
    (rpc.id !== undefined && rpc.id !== null && typeof rpc.id !== 'string' && typeof rpc.id !== 'number')
  ) {
    sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  const { id, method, params } = rpc;
  const result = (value: unknown) => sendJson(res, 200, { jsonrpc: '2.0', id, result: value });
  const error = (code: number, message: string) => sendJson(res, 200, { jsonrpc: '2.0', id, error: { code, message } });
  const textContent = (text: string) => [{ type: 'text', text }];

  try {
    if (method === 'initialize' || method === 'notifications/initialized' || method === 'tools/list') {
      handlers.onMemberReady?.(caller, method);
    }
    if (id === undefined) {
      res.writeHead(202);
      res.end();
      return;
    }
    switch (method) {
      case 'initialize':
        result({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'p2p-council', version: '1.0.0' } });
        break;
      case 'ping':
        result({});
        break;
      case 'tools/list':
        result({ tools: TOOLS });
        break;
      case 'tools/call': {
        if (!isRecord(params) || typeof params.name !== 'string') {
          error(-32602, 'Expected a tool name');
          break;
        }
        if (params.name === 'p2p_ls') {
          result({ content: textContent(await handlers.onListMembers(caller)) });
          break;
        }
        if (params.name !== 'p2p_send') {
          error(-32601, 'Unknown tool');
          break;
        }
        const args = params.arguments;
        if (
          !isRecord(args) ||
          typeof args.to !== 'string' ||
          typeof args.message !== 'string' ||
          (args.triggerTurn !== undefined && typeof args.triggerTurn !== 'boolean')
        ) {
          error(-32602, 'Expected to and message strings and an optional triggerTurn boolean');
          break;
        }
        const { text, isError } = await handlers.onSendMessage(caller, { to: args.to, message: args.message, triggerTurn: args.triggerTurn });
        result({ content: textContent(text), isError });
        break;
      }
      default:
        error(-32601, 'Method not found');
    }
  } catch {
    error(-32603, 'Internal error');
  }
}
