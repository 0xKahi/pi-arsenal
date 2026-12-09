import type { IncomingMessage, ServerResponse } from 'node:http';
import { RawDataParser } from '../../utils/raw-data-parser.util.ts';
import { COUNCIL_MCP_SERVER_NAME, MCP_MAX_BODY_BYTES, P2P_CHAT_TOOL_NAME, P2P_LS_TOOL_NAME } from './constants.ts';

const TOOLS = [
  {
    name: P2P_LS_TOOL_NAME,
    description: 'List connected council members and their roles and working directories.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: P2P_CHAT_TOOL_NAME,
    description: 'Send messages to connected council members without waiting for replies.',
    inputSchema: {
      type: 'object',
      properties: {
        requests: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              to: { type: 'string', minLength: 1, description: 'Unique recipient name from p2p_ls.' },
              message: { type: 'string', minLength: 1, description: 'Message to deliver.' },
            },
            required: ['to', 'message'],
            additionalProperties: false,
          },
        },
      },
      required: ['requests'],
      additionalProperties: false,
    },
  },
];

type ChatRequest = { to: string; message: string };

interface CouncilMcpHandlers {
  authenticateMember: (bearerToken: string) => string | undefined;
  onMemberReady?: (memberName: string, method: string) => void;
  onListMembers: (callerName: string) => string | Promise<string>;
  onSendMessage: (callerName: string, args: ChatRequest) => { text: string; isError?: boolean } | Promise<{ text: string; isError?: boolean }>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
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
    if (Number(req.headers['content-length']) > MCP_MAX_BODY_BYTES) {
      res.setHeader('Connection', 'close');
      sendJson(res, 413, { error: 'Request body too large' });
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    // On overflow, leave the socket open long enough to send the 413 response.
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > MCP_MAX_BODY_BYTES) {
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
    !RawDataParser.isRecord(rpc) ||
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
        result({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: COUNCIL_MCP_SERVER_NAME, version: '1.0.0' } });
        break;
      case 'ping':
        result({});
        break;
      case 'tools/list':
        result({ tools: TOOLS });
        break;
      case 'tools/call': {
        if (!RawDataParser.isRecord(params) || typeof params.name !== 'string') {
          error(-32602, 'Expected a tool name');
          break;
        }
        if (params.name === P2P_LS_TOOL_NAME) {
          result({ content: textContent(await handlers.onListMembers(caller)) });
          break;
        }
        if (params.name !== P2P_CHAT_TOOL_NAME) {
          error(-32601, 'Unknown tool');
          break;
        }
        const args = params.arguments;
        const invalidChat = (message: string) => result({ content: textContent(message), isError: true });
        if (!RawDataParser.isRecord(args) || !Array.isArray(args.requests) || args.requests.length === 0) {
          invalidChat('Expected a non-empty requests array');
          break;
        }
        if (Object.keys(args).length !== 1) {
          invalidChat('Expected only the requests field');
          break;
        }

        const requests: ChatRequest[] = [];
        const targets = new Set<string>();
        for (const [index, entry] of args.requests.entries()) {
          if (
            !RawDataParser.isRecord(entry) ||
            typeof entry.to !== 'string' ||
            !entry.to.trim() ||
            typeof entry.message !== 'string' ||
            !entry.message.trim() ||
            Object.keys(entry).length !== 2
          ) {
            invalidChat(`requests[${index}] must contain only non-empty to and message strings`);
            return;
          }
          const { to, message } = entry;
          if (targets.has(to)) {
            invalidChat(`Duplicate target ${JSON.stringify(to)}`);
            return;
          }
          targets.add(to);
          requests.push({ to, message });
        }

        const outcomes = await Promise.all(
          requests.map(async request => {
            try {
              const outcome = await handlers.onSendMessage(caller, request);
              return { ...outcome, to: request.to };
            } catch {
              return { to: request.to, text: 'Internal error', isError: true };
            }
          }),
        );
        const summary = outcomes.map(({ to, text, isError }) => `${JSON.stringify(to)}: ${isError ? 'Failed: ' : ''}${text}`);
        result({ content: textContent(summary.join('\n')), isError: outcomes.every(outcome => outcome.isError === true) });
        break;
      }
      default:
        error(-32601, 'Method not found');
    }
  } catch {
    error(-32603, 'Internal error');
  }
}
