import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

// This file is copied as a standalone shim; keep its constants local.
const SERVER_NAME = 'p2p-council';
const MCP_REQUEST_TIMEOUT_MS = 30_000;

interface BridgeTarget {
  url: string;
  authorization: string;
}

type RequestId = string | number | null;

export function readBridgeTarget(configPath = process.env.P2P_COUNCIL_MCP_CONFIG): BridgeTarget | undefined {
  if (!configPath) return undefined;
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const entry = config?.mcpServers?.[SERVER_NAME];
    const authorization: unknown = entry?.headers?.Authorization;
    if (typeof entry?.url !== 'string' || typeof authorization !== 'string' || !/^Bearer [!-~]+$/i.test(authorization)) {
      return undefined;
    }
    const url = new URL(entry.url);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
      return { url: url.href, authorization };
    }
  } catch {
    // The CLI reports an unusable config only when a path was explicitly set.
  }
  return undefined;
}

function rpcError(id: RequestId, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export async function handleBridgeMessage(line: string, target?: BridgeTarget, configError?: string): Promise<unknown> {
  if (!line.trim()) return undefined;
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return rpcError(null, -32600, 'Invalid request');
  }
  if (!('method' in message)) return undefined;
  if (!('jsonrpc' in message)) {
    return rpcError(null, -32600, 'Invalid request');
  }
  const { jsonrpc, method } = message;
  const id = 'id' in message ? message.id : undefined;
  if (jsonrpc !== '2.0' || typeof method !== 'string' || (id !== undefined && id !== null && typeof id !== 'number' && typeof id !== 'string')) {
    return rpcError(null, -32600, 'Invalid request');
  }

  if (target) {
    const failure = (message: string) => (id === undefined ? undefined : rpcError(id, -32000, message));
    let response: Response;
    try {
      response = await fetch(target.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: target.authorization },
        body: line,
        redirect: 'error',
        signal: AbortSignal.timeout(MCP_REQUEST_TIMEOUT_MS),
      });
    } catch {
      return failure('Could not reach the p2p-council MCP server');
    }
    if (id === undefined || !response.ok) {
      await response.body?.cancel().catch(() => {});
      return id === undefined ? undefined : rpcError(id, -32000, `p2p-council MCP server returned HTTP ${response.status}`);
    }
    try {
      return await response.json();
    } catch {
      return failure('p2p-council MCP server returned invalid JSON');
    }
  }

  if (id === undefined) return undefined;
  if (configError && (method === 'initialize' || method === 'tools/list' || method === 'tools/call')) {
    return rpcError(id, -32000, configError);
  }
  const result = (value: unknown) => ({ jsonrpc: '2.0', id, result: value });
  switch (method) {
    case 'initialize':
      return result({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: '1.0.0' } });
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools: [] });
    case 'tools/call':
      return rpcError(id, -32601, 'p2p-council is not active in this session');
    default:
      return rpcError(id, -32601, 'Method not found');
  }
}

async function runGeminiMcpBridge(): Promise<void> {
  const configPath = process.env.P2P_COUNCIL_MCP_CONFIG;
  const target = readBridgeTarget(configPath);
  const configError = configPath && !target ? `Unreadable or invalid p2p-council MCP config at ${JSON.stringify(configPath)}` : undefined;
  if (configError) process.stderr.write(`${configError}\n`);

  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const inFlight = new Set<Promise<void>>();
  for await (const line of lines) {
    const pending: Promise<void> = handleBridgeMessage(line, target, configError)
      .then(response => {
        if (response !== undefined) process.stdout.write(`${JSON.stringify(response)}\n`);
      })
      .finally(() => inFlight.delete(pending));
    inFlight.add(pending);
  }
  await Promise.allSettled(inFlight);
}

if (import.meta.main) await runGeminiMcpBridge();
