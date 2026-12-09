import { randomUUID } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Atomic } from '../../utils/atomic.util.ts';
import { PathUtil } from '../../utils/path.util.ts';
import { RawDataParser } from '../../utils/raw-data-parser.util.ts';
import { COUNCIL_MCP_SERVER_NAME, P2P_CHAT_TOOL_NAME, P2P_LS_TOOL_NAME } from './constants.ts';

export function getGeminiMcpBridgePath(homeDir = homedir()): string {
  return join(homeDir, '.arsenal', 'gemini-mcp-bridge.ts');
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function readIfPresent(filePath: string): Promise<Buffer | undefined> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

async function readMcpConfig(filePath: string): Promise<{ config: Record<string, unknown>; servers: Record<string, unknown> }> {
  const errorPrefix = `Invalid Gemini MCP config at ${filePath}`;
  const config =
    (await RawDataParser.readJsonObjectAsync(filePath, {
      allowBlank: true,
      onMalformed: error => {
        throw new Error(`${errorPrefix}: ${error.message}`, { cause: error });
      },
    })) ?? {};
  const servers = config.mcpServers === undefined ? {} : config.mcpServers;
  if (!RawDataParser.isRecord(servers)) throw new Error(`${errorPrefix}: mcpServers must be a JSON object`);
  return { config, servers };
}

let bridgeSource: Promise<Buffer> | undefined;

function readBridgeSource(): Promise<Buffer> {
  if (!bridgeSource) {
    bridgeSource = readFile(new URL('./gemini-mcp-bridge.ts', import.meta.url)).catch(error => {
      bridgeSource = undefined;
      throw error;
    });
  }
  return bridgeSource;
}

async function installGeminiMcpBridge(homeDir: string): Promise<string> {
  const bridgePath = getGeminiMcpBridgePath(homeDir);
  const [source, installed] = await Promise.all([readBridgeSource(), readIfPresent(bridgePath)]);
  if (installed?.equals(source)) return bridgePath;

  await mkdir(dirname(bridgePath), { recursive: true, mode: 0o700 });
  const tempPath = `${bridgePath}.tmp.${randomUUID()}`;
  try {
    await writeFile(tempPath, source, { mode: 0o600, flag: 'wx' });
    await rename(tempPath, bridgePath);
  } finally {
    await rm(tempPath, { force: true });
  }
  return bridgePath;
}

export async function ensureGeminiMcpBridge({ homeDir = homedir(), bridgePath }: { homeDir?: string; bridgePath?: string } = {}): Promise<void> {
  const filePath = join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const targetPath = await PathUtil.resolveWorkspacePathAsync(filePath);
  await Atomic.serialize(targetPath, async () => {
    const { config, servers } = await readMcpConfig(filePath);
    const resolvedBridgePath = bridgePath ?? (await installGeminiMcpBridge(homeDir));
    const existing = servers[COUNCIL_MCP_SERVER_NAME];
    if (
      RawDataParser.isRecord(existing) &&
      existing.command === 'bun' &&
      Array.isArray(existing.args) &&
      existing.args.length === 1 &&
      existing.args[0] === resolvedBridgePath
    ) {
      return;
    }

    const currentStat = await stat(targetPath).catch(error => {
      if (!isNotFound(error)) throw error;
      return undefined;
    });
    const mode = currentStat ? currentStat.mode & 0o777 : 0o600;
    const entry = { ...(RawDataParser.isRecord(existing) ? existing : {}), command: 'bun', args: [resolvedBridgePath] };
    await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
    await Atomic.write({ filePath: targetPath, data: { ...config, mcpServers: { ...servers, [COUNCIL_MCP_SERVER_NAME]: entry } }, mode });
  });
}

/** Only pass trustedWorkspaceCwd after checking that it is inside or equal to the caller's workspace. */
export async function writeGeminiSessionSettings({
  filePath,
  trustedWorkspaceCwd,
}: {
  filePath: string;
  trustedWorkspaceCwd?: string;
}): Promise<void> {
  const settings: { permissions: { allow: string[] }; trustedWorkspaces?: string[] } = {
    permissions: { allow: [`mcp(${COUNCIL_MCP_SERVER_NAME}/${P2P_LS_TOOL_NAME})`, `mcp(${COUNCIL_MCP_SERVER_NAME}/${P2P_CHAT_TOOL_NAME})`] },
  };
  if (trustedWorkspaceCwd !== undefined) {
    settings.trustedWorkspaces = [await PathUtil.resolveWorkspacePathAsync(trustedWorkspaceCwd)];
  }
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  await Atomic.write({ filePath, data: settings, mode: 0o600 });
}

export function removeGeminiSessionSettings(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}
