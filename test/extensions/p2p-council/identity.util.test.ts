import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { resolveP2pIdentity } from '../../../src/extensions/p2p-council/identity.util.ts';

describe('resolveP2pIdentity', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-identity-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('falls back to basename(cwd) when .arsenal/p2p-role.yml is absent', () => {
    const identity = resolveP2pIdentity(dir);
    expect(identity.name).toBe(basename(dir));
    expect(identity.role).toBeUndefined();
    expect(identity.description).toBeUndefined();
  });

  test('trims the name and prefers role over legacy description', () => {
    mkdirSync(join(dir, '.arsenal'), { recursive: true });
    writeFileSync(join(dir, '.arsenal', 'p2p-role.yml'), 'name: " reviewer "\nrole: " reviews PRs "\ndescription: legacy\n');

    expect(resolveP2pIdentity(dir)).toEqual({ name: 'reviewer', role: 'reviews PRs', description: 'reviews PRs' });
  });

  test.each(['""', '"   "', '42', 'null'])('does not use legacy description when role is explicitly %s', (rawRole) => {
    mkdirSync(join(dir, '.arsenal'), { recursive: true });
    writeFileSync(join(dir, '.arsenal', 'p2p-role.yml'), `role: ${rawRole}\ndescription: legacy\n`);

    const identity = resolveP2pIdentity(dir);
    expect(identity.role).toBeUndefined();
    expect(identity.description).toBeUndefined();
  });

  test('falls back to basename(cwd) and trimmed legacy description when name and role are absent', () => {
    mkdirSync(join(dir, '.arsenal'), { recursive: true });
    writeFileSync(join(dir, '.arsenal', 'p2p-role.yml'), 'description: " only a description "\n');

    expect(resolveP2pIdentity(dir)).toEqual({ name: basename(dir), role: 'only a description', description: 'only a description' });
  });

  test('falls back gracefully on invalid YAML', () => {
    mkdirSync(join(dir, '.arsenal'), { recursive: true });
    writeFileSync(join(dir, '.arsenal', 'p2p-role.yml'), ':::not: valid: yaml:::');

    const identity = resolveP2pIdentity(dir);
    expect(identity.name).toBe(basename(dir));
    expect(identity.description).toBeUndefined();
  });

  test('does not walk upward from cwd to find .arsenal', () => {
    const nested = join(dir, 'nested', 'deeper');
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(dir, '.arsenal'), { recursive: true });
    writeFileSync(join(dir, '.arsenal', 'p2p-role.yml'), 'name: parent-level\n');

    const identity = resolveP2pIdentity(nested);
    expect(identity.name).toBe(basename(nested));
  });
});
