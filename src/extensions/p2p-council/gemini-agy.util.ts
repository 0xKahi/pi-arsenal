import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Atomic } from '../../utils/atomic.util.ts';

export const GEMINI_MCP_SERVER_NAME = 'p2p-council';

export function getGeminiMcpBridgePath(homeDir = homedir()): string {
  return join(homeDir, '.arsenal', 'gemini-mcp-bridge.ts');
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readIfPresent(filePath: string): Buffer | undefined {
  try {
    return readFileSync(filePath);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

function readMcpConfig(filePath: string): { config: Record<string, unknown>; servers: Record<string, unknown> } {
  const raw = readIfPresent(filePath)?.toString('utf8').trim();
  const errorPrefix = `Invalid Gemini MCP config at ${filePath}`;
  let config: unknown;
  try {
    config = raw ? JSON.parse(raw) : {};
  } catch (error) {
    throw new Error(`${errorPrefix}: malformed JSON`, { cause: error });
  }

  if (!isRecord(config)) throw new Error(`${errorPrefix}: expected a JSON object`);
  const servers = config.mcpServers === undefined ? {} : config.mcpServers;
  if (!isRecord(servers)) throw new Error(`${errorPrefix}: mcpServers must be a JSON object`);
  return { config, servers };
}

function installGeminiMcpBridge(homeDir: string): string {
  const bridgePath = getGeminiMcpBridgePath(homeDir);
  const source = readFileSync(fileURLToPath(new URL('./gemini-mcp-bridge.ts', import.meta.url)));
  if (readIfPresent(bridgePath)?.equals(source)) return bridgePath;

  mkdirSync(dirname(bridgePath), { recursive: true, mode: 0o700 });
  const tempPath = `${bridgePath}.tmp.${randomUUID()}`;
  try {
    writeFileSync(tempPath, source, { mode: 0o600, flag: 'wx' });
    renameSync(tempPath, bridgePath);
  } finally {
    rmSync(tempPath, { force: true });
  }
  return bridgePath;
}

export function ensureGeminiMcpBridge({ homeDir = homedir(), bridgePath }: { homeDir?: string; bridgePath?: string } = {}): void {
  const filePath = join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const { config, servers } = readMcpConfig(filePath);
  const resolvedBridgePath = bridgePath ?? installGeminiMcpBridge(homeDir);
  const existing = servers[GEMINI_MCP_SERVER_NAME];
  if (
    isRecord(existing) &&
    existing.command === 'bun' &&
    Array.isArray(existing.args) &&
    existing.args.length === 1 &&
    existing.args[0] === resolvedBridgePath
  ) {
    return;
  }

  let targetPath: string;
  try {
    targetPath = realpathSync(filePath);
  } catch (error) {
    if (!isNotFound(error)) throw error;
    targetPath = filePath;
  }
  const stat = statSync(targetPath, { throwIfNoEntry: false });
  const mode = stat ? stat.mode & 0o777 : 0o600;
  const entry = { ...(isRecord(existing) ? existing : {}), command: 'bun', args: [resolvedBridgePath] };
  mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 });
  Atomic.writeSync({ filePath: targetPath, data: { ...config, mcpServers: { ...servers, [GEMINI_MCP_SERVER_NAME]: entry } }, mode });
}

/** Only pass trustedWorkspaceCwd after checking that it is inside or equal to the caller's workspace. */
export function writeGeminiSessionSettings({ filePath, trustedWorkspaceCwd }: { filePath: string; trustedWorkspaceCwd?: string }): void {
  const settings: { permissions: { allow: string[] }; trustedWorkspaces?: string[] } = {
    permissions: { allow: [`mcp(${GEMINI_MCP_SERVER_NAME}/p2p_ls)`, `mcp(${GEMINI_MCP_SERVER_NAME}/p2p_chat)`] },
  };
  if (trustedWorkspaceCwd !== undefined) {
    let workspace: string;
    try {
      workspace = realpathSync(trustedWorkspaceCwd);
    } catch (error) {
      if (!isNotFound(error)) throw error;
      workspace = resolve(trustedWorkspaceCwd);
    }
    settings.trustedWorkspaces = [workspace];
  }
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  Atomic.writeSync({ filePath, data: settings });
}

export function removeGeminiSessionSettings(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}
