import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  ensureGeminiMcpBridge,
  getGeminiMcpBridgePath,
  removeGeminiSessionSettings,
  writeGeminiSessionSettings,
} from '../../../src/extensions/p2p-council/gemini-agy.util.ts';

const serverKey = 'p2p-council';
const bridgePath = '/custom/gemini-mcp-bridge.ts';
const entry = { command: 'bun', args: [bridgePath] };
const unrelated = { command: 'other-server', args: ['--stdio'] };

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

describe('ensureGeminiMcpBridge', () => {
  let homeDir: string;
  let configPath: string;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), 'gemini-agy-'));
    configPath = join(homeDir, '.gemini', 'config', 'mcp_config.json');
  });

  afterEach(() => rmSync(homeDir, { recursive: true, force: true }));

  function seedConfig(raw: string): void {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, raw, { mode: 0o644 });
  }

  test('installs and syncs the stable private shim without rewriting matching bytes', async () => {
    const shim = getGeminiMcpBridgePath(homeDir);
    const source = readFileSync(new URL('../../../src/extensions/p2p-council/gemini-mcp-bridge.ts', import.meta.url));

    await Promise.all([ensureGeminiMcpBridge({ homeDir }), ensureGeminiMcpBridge({ homeDir })]);

    expect(shim).toBe(join(homeDir, '.arsenal', 'gemini-mcp-bridge.ts'));
    expect(readFileSync(shim)).toEqual(source);
    expect(statSync(shim).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(shim)).mode & 0o777).toBe(0o700);
    expect(readJson(configPath)).toEqual({ mcpServers: { [serverKey]: { command: 'bun', args: [shim] } } });
    expect(statSync(configPath).mode & 0o777).toBe(0o600);

    const configInode = statSync(configPath).ino;
    const shimInode = statSync(shim).ino;
    await ensureGeminiMcpBridge({ homeDir });
    expect(statSync(shim).ino).toBe(shimInode);

    writeFileSync(shim, 'old bridge source');
    await ensureGeminiMcpBridge({ homeDir });
    expect(readFileSync(shim)).toEqual(source);
    expect(statSync(shim).ino).not.toBe(shimInode);
    expect(statSync(configPath).ino).toBe(configInode);
  });

  test('atomically updates the bridge command while preserving user settings and the existing file mode', async () => {
    const extra = { timeoutSeconds: 5, disabled: true, enabledTools: ['p2p_ls'] };
    const stale = { ...extra, command: 'old', args: ['/stale/path.ts'] };
    seedConfig(JSON.stringify({ theme: 'dark', mcpServers: { unrelated, [serverKey]: stale } }));
    const inode = statSync(configPath).ino;

    await ensureGeminiMcpBridge({ homeDir, bridgePath });

    expect(readJson(configPath)).toEqual({ theme: 'dark', mcpServers: { unrelated, [serverKey]: { ...extra, ...entry } } });
    expect(statSync(configPath).ino).not.toBe(inode);
    expect(statSync(configPath).mode & 0o777).toBe(0o644);
    expect(existsSync(getGeminiMcpBridgePath(homeDir))).toBe(false);
    expect(readdirSync(dirname(configPath))).toEqual(['mcp_config.json']);
  });

  test('does not rewrite a matching command and args even with extra fields', async () => {
    const raw = JSON.stringify({ mcpServers: { unrelated, [serverKey]: { ...entry, timeoutSeconds: 5, disabled: true } } });
    seedConfig(raw);
    const inode = statSync(configPath).ino;

    await ensureGeminiMcpBridge({ homeDir, bridgePath });

    expect(statSync(configPath).ino).toBe(inode);
    expect(readFileSync(configPath, 'utf8')).toBe(raw);
  });

  test('updates the real target without replacing the symlink or changing its target mode', async () => {
    const target = join(homeDir, 'dotfiles', 'mcp.json');
    mkdirSync(dirname(target));
    writeFileSync(target, '{}', { mode: 0o600 });
    chmodSync(target, 0o664);
    mkdirSync(dirname(configPath), { recursive: true });
    symlinkSync(target, configPath);
    const inode = statSync(target).ino;

    await ensureGeminiMcpBridge({ homeDir, bridgePath });

    expect(readlinkSync(configPath)).toBe(target);
    expect(readJson(target)).toEqual({ mcpServers: { [serverKey]: entry } });
    expect(statSync(target).mode & 0o777).toBe(0o664);
    expect(statSync(target).ino).not.toBe(inode);
  });

  test('adds the server map to an existing config without one', async () => {
    seedConfig('{"theme":"dark"}');
    await ensureGeminiMcpBridge({ homeDir, bridgePath });
    expect(readJson(configPath)).toEqual({ theme: 'dark', mcpServers: { [serverKey]: entry } });
  });

  test.each(['', '  \n '])('treats blank config as empty: %j', async raw => {
    seedConfig(raw);
    await ensureGeminiMcpBridge({ homeDir, bridgePath });
    expect(readJson(configPath)).toEqual({ mcpServers: { [serverKey]: entry } });
  });

  test.each(['{broken', 'null', '[]', '{"mcpServers":[]}', '{"mcpServers":null}'])('does not overwrite an invalid config: %s', async raw => {
    seedConfig(raw);
    await expect(ensureGeminiMcpBridge({ homeDir, bridgePath })).rejects.toThrow(`Invalid Gemini MCP config at ${configPath}:`);
    expect(readFileSync(configPath, 'utf8')).toBe(raw);
    expect(readdirSync(dirname(configPath))).toEqual(['mcp_config.json']);
  });
});

describe('Gemini session settings', () => {
  let dir: string;
  let filePath: string;
  const permissions = { allow: ['mcp(p2p-council/p2p_ls)', 'mcp(p2p-council/p2p_chat)'] };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gemini-agy-settings-'));
    filePath = join(dir, 'sessions', 'settings.json');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('writes a private settings file with only the scoped MCP permission by default', async () => {
    await writeGeminiSessionSettings({ filePath });
    expect(readJson(filePath)).toEqual({ permissions });
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
  });

  test('includes the resolved workspace only when explicitly provided', async () => {
    const workspace = join(dir, 'workspace');
    const alias = join(dir, 'alias');
    mkdirSync(workspace);
    symlinkSync(workspace, alias);

    await writeGeminiSessionSettings({ filePath, trustedWorkspaceCwd: alias });

    expect(readJson(filePath)).toEqual({ permissions, trustedWorkspaces: [realpathSync(workspace)] });
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
  });

  test('falls back to a resolved path for a nonexistent workspace', async () => {
    const trustedWorkspaceCwd = `${dir}/missing/../workspace`;

    await writeGeminiSessionSettings({ filePath, trustedWorkspaceCwd });

    expect(readJson(filePath)).toEqual({ permissions, trustedWorkspaces: [resolve(trustedWorkspaceCwd)] });
  });

  test('removes the settings file and tolerates an already missing file', async () => {
    await writeGeminiSessionSettings({ filePath });
    removeGeminiSessionSettings(filePath);
    expect(existsSync(filePath)).toBe(false);
    expect(() => removeGeminiSessionSettings(filePath)).not.toThrow();
  });
});
