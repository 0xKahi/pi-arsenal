import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { EXTENSION_ID } from '../../src/constants.ts';
import { PathUtil } from '../../src/utils/path.util.ts';

const agentsSuffix = path.join('extensions', EXTENSION_ID, 'agents');

describe('PathUtil.resolveWorkspacePath', () => {
  test('resolves symlinks to the real workspace', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'arsenal-workspace-'));
    try {
      const workspace = path.join(dir, 'workspace');
      const alias = path.join(dir, 'alias');
      mkdirSync(workspace);
      symlinkSync(workspace, alias);
      expect(PathUtil.resolveWorkspacePath(alias)).toBe(realpathSync(workspace));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('resolves a missing relative workspace to an absolute path', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'arsenal-workspace-'));
    try {
      const missing = path.relative(process.cwd(), path.join(dir, 'missing'));
      expect(PathUtil.resolveWorkspacePath(missing)).toBe(path.resolve(missing));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('rethrows errors other than ENOENT', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'arsenal-workspace-'));
    try {
      const loop = path.join(dir, 'loop');
      symlinkSync(loop, loop);
      expect(() => PathUtil.resolveWorkspacePath(loop)).toThrow(expect.objectContaining({ code: 'ELOOP' }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('PathUtil.getAgentsDirectory', () => {
  test('resolves the global directory under the agent directory', () => {
    expect(PathUtil.getAgentsDirectory({ type: 'global' })).toBe(path.join(getAgentDir(), agentsSuffix));
  });

  test('resolves the project directory under the project .pi directory', () => {
    const cwd = path.join(path.sep, 'work', 'project');
    expect(PathUtil.getAgentsDirectory({ type: 'project', cwd })).toBe(path.join(cwd, '.pi', agentsSuffix));
  });

  test('returns a path rather than throwing for a root that does not exist', () => {
    const cwd = path.join(tmpdir(), 'arsenal-path-util-missing-root');
    expect(() => PathUtil.getAgentsDirectory({ type: 'project', cwd })).not.toThrow();
    expect(PathUtil.getAgentsDirectory({ type: 'project', cwd })).toContain(cwd);
  });
});
