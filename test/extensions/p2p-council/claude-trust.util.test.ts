import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ensureClaudeWorkspaceTrusted } from '../../../src/extensions/p2p-council/claude-trust.util.ts';

describe('ensureClaudeWorkspaceTrusted', () => {
  let dir: string;
  let config: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'claude-trust-'));
    config = join(dir, '.claude.json');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('creates a private config and falls back to the absolute path for a missing workspace', () => {
    const missing = join(dir, 'missing');
    ensureClaudeWorkspaceTrusted(missing, config);
    expect(statSync(config).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ projects: { [resolve(missing)]: { hasTrustDialogAccepted: true } } });
  });

  test('resolves symlinks and preserves top-level keys, other projects, and workspace fields', () => {
    const workspace = join(dir, 'project');
    const link = join(dir, 'alias');
    mkdirSync(workspace);
    symlinkSync(workspace, link);
    const canonical = realpathSync(workspace);
    const projects = {
      [canonical]: { hasTrustDialogAccepted: false, allowedTools: ['Read'], otherField: { keep: true } },
      '/somewhere/else': { hasTrustDialogAccepted: false, keep: true },
    };
    writeFileSync(config, JSON.stringify({ projects, numStartups: 7, theme: 'dark' }));
    ensureClaudeWorkspaceTrusted(link, config);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({
      numStartups: 7,
      theme: 'dark',
      projects: { ...projects, [canonical]: { ...projects[canonical], hasTrustDialogAccepted: true } },
    });
  });

  test('does not rewrite an already-trusted config', () => {
    const raw = JSON.stringify({ projects: { [realpathSync(dir)]: { hasTrustDialogAccepted: true } } });
    writeFileSync(config, raw);
    const inode = statSync(config).ino;
    ensureClaudeWorkspaceTrusted(dir, config);
    expect(statSync(config).ino).toBe(inode);
    expect(readFileSync(config, 'utf8')).toBe(raw);
  });

  test.each(['{broken', 'null', '[]', '{"projects":[]}'])('does not clobber unexpected config contents: %s', raw => {
    writeFileSync(config, raw);
    ensureClaudeWorkspaceTrusted(dir, config);
    expect(readFileSync(config, 'utf8')).toBe(raw);
  });
});
