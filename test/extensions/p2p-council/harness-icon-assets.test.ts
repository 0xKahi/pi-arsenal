import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type HarnessIconKind, importHarnessIcon } from '../../../src/extensions/p2p-council/widget/harness-icon-assets';

const kinds: HarnessIconKind[] = ['pi', 'claude', 'gemini', 'codex'];

function pngInfo(base64: string) {
  const b = Buffer.from(base64, 'base64');
  return { signature: b.subarray(0, 8).toString('hex'), width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] };
}

test('each harness maps to a distinct square transparent PNG', async () => {
  const seen = new Set<string>();
  for (const kind of kinds) {
    const { default: data } = await importHarnessIcon(kind);
    seen.add(data);
    const info = pngInfo(data);
    expect(info.signature).toBe('89504e470d0a1a0a');
    expect(info.width).toBe(info.height);
    expect(info.colorType).toBe(6); // RGBA
  }
  expect(seen.size).toBe(4);
});

test('codex icon is the pi-qol 36x36 PNG with the design digest', async () => {
  const { default: data } = await importHarnessIcon('codex');
  const info = pngInfo(data);
  expect([info.width, info.height, info.colorType]).toEqual([36, 36, 6]);
  expect(createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex')).toBe(
    '91ab1a6c51667bed2d320e23b606a628dab313ea9c3656200e2bcdc3271dfb65',
  );
});

test('icon modules are published and the loader has no local source paths', () => {
  const pkg = JSON.parse(readFileSync(join(import.meta.dir, '../../../package.json'), 'utf8'));
  expect(pkg.files).toContain('src');
  const dir = join(import.meta.dir, '../../../src/extensions/p2p-council/widget');
  const sources = [
    readFileSync(join(dir, 'harness-icon-assets.ts'), 'utf8'),
    ...kinds.map(k => readFileSync(join(dir, 'icons', `${k}-icon.ts`), 'utf8')),
  ];
  for (const s of sources) expect(s).not.toMatch(/\/Users\/|Pictures|\.svg'/);
  expect(sources[0]).toContain("import('./icons/pi-icon')");
});
