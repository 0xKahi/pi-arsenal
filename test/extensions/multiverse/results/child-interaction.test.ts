import { describe, expect, it } from 'bun:test';
import type { SessionEntry, SessionMessageEntry } from '@earendil-works/pi-coding-agent';
import { MAX_OUTPUT_BYTES as CONSTANT_BYTES, MAX_OUTPUT_LINES as CONSTANT_LINES } from '../../../../src/extensions/multiverse/constants.ts';
import {
  type ChildInteraction,
  capOutput,
  createInteractionId,
  indexLatestInteractions,
  isChildInteraction,
  isSpawnToolDetails,
  latestChildInteraction,
  MAX_OUTPUT_BYTES,
  MAX_OUTPUT_LINES,
  resolveCheckpointAfter,
  TRUNCATION_MARKER,
} from '../../../../src/extensions/multiverse/results/child-interaction.ts';
import { childInteraction } from '../interaction-fixture.ts';

const byteLength = (value: string) => new TextEncoder().encode(value).length;

describe('ChildInteraction', () => {
  it('serializes branch-scoped interaction and checkpoint correlation', () => {
    const interaction = childInteraction({ checkpointBefore: 'leaf-before', checkpointAfter: 'leaf-after' });

    expect(JSON.parse(JSON.stringify(interaction))).toEqual(interaction);
    expect(isChildInteraction(interaction)).toBe(true);
    expect(createInteractionId(2)).toBe('mv-interaction-2');
  });

  it('rejects payloads that are not a complete interaction', () => {
    expect(isChildInteraction({ version: 1 })).toBe(false);
    expect(isChildInteraction(childInteraction({ agent: undefined as never }))).toBe(false);
    expect(isChildInteraction(childInteraction({ status: 'unknown' as never }))).toBe(false);
    expect(isSpawnToolDetails({ version: 1, kind: 'spawn', interactions: [] })).toBe(true);
    expect(isSpawnToolDetails({ version: 1, kind: 'other', interactions: [] })).toBe(false);
  });

  it('retains the newest valid aborted entry or falls back to the prior checkpoint', () => {
    expect(resolveCheckpointAfter('prior', 'newest')).toBe('newest');
    expect(resolveCheckpointAfter('prior', null)).toBe('prior');
    expect(resolveCheckpointAfter('prior', 'missing', id => id !== 'missing')).toBe('prior');
    expect(resolveCheckpointAfter(null, null)).toBeNull();
  });
});

describe('capOutput', () => {
  it('declares its thresholds in one place', () => {
    expect(MAX_OUTPUT_LINES).toBe(CONSTANT_LINES);
    expect(MAX_OUTPUT_BYTES).toBe(CONSTANT_BYTES);
  });

  it('marks the cut point and reports the full size without any file reference', () => {
    const input = Array.from({ length: MAX_OUTPUT_LINES + 1 }, (_, index) => `line-${index}`).join('\n');

    const result = capOutput(input, { maxLines: MAX_OUTPUT_LINES, maxBytes: Number.POSITIVE_INFINITY });

    expect(result.truncated).toBe(true);
    expect(result.content).toContain('line-0');
    expect(result.content).not.toContain(`line-${MAX_OUTPUT_LINES}`);
    expect(result.content.endsWith(TRUNCATION_MARKER)).toBe(true);
    expect(result.reference).toEqual({ totalBytes: input.length, totalLines: MAX_OUTPUT_LINES + 1 });
  });

  it('leaves routine verbose output whole', () => {
    const routine = Array.from({ length: 300 }, (_, index) => `a fairly wordy report line ${index}`).join('\n');

    expect(capOutput('short').truncated).toBe(false);
    expect(capOutput(routine).truncated).toBe(false);
    expect(capOutput(routine).content).toBe(routine);
  });

  it('honours the byte cap on multi-byte content without splitting a code point', () => {
    const input = '★'.repeat(20_000);

    const result = capOutput(input, { maxLines: MAX_OUTPUT_LINES, maxBytes: 100 });
    const body = result.content.slice(0, -TRUNCATION_MARKER.length);

    expect(result.truncated).toBe(true);
    expect(byteLength(body)).toBeLessThanOrEqual(100);
    expect(body).toBe('★'.repeat(33));
    expect(body).not.toContain('\uFFFD');
    expect(result.reference?.totalBytes).toBe(byteLength(input));
  });

  it('applies the byte cap after line capping for oversized single-line output', () => {
    const result = capOutput('a'.repeat(MAX_OUTPUT_BYTES * 2));

    expect(result.truncated).toBe(true);
    expect(byteLength(result.content.slice(0, -TRUNCATION_MARKER.length))).toBe(MAX_OUTPUT_BYTES);
  });
});

const spawnDetails = (interactions: unknown[]) => ({ version: 1, kind: 'spawn', interactions });

const resultEntry = (id: string, details: unknown): SessionEntry =>
  ({
    type: 'message',
    id,
    parentId: null,
    timestamp: '2026-01-01T00:00:00.000Z',
    message: { role: 'toolResult', details, isError: false, toolCallId: id, toolName: 'spawn', content: [], timestamp: 0 },
  }) as SessionMessageEntry;

const interaction = (childSessionId: string, checkpointAfter: string | null, status: ChildInteraction['status']) =>
  childInteraction({ childSessionId, checkpointAfter, status, interactionId: `${childSessionId}-interaction` });

describe('latestChildInteraction', () => {
  it('accepts persisted details from before skill grants and thinking level were recorded', () => {
    const legacy = interaction('child-1', 'checkpoint-1', 'success');
    const details = JSON.parse(JSON.stringify(spawnDetails([legacy])));
    const persisted = details.interactions[0];

    expect(persisted).not.toHaveProperty('grantedSkills');
    expect(persisted).not.toHaveProperty('droppedSkills');
    expect(persisted.telemetry).not.toHaveProperty('thinkingLevel');
    expect(isChildInteraction(persisted)).toBe(true);
    expect(isSpawnToolDetails(details)).toBe(true);
    expect(latestChildInteraction([resultEntry('legacy', details)], 'child-1')).toEqual(legacy);
  });

  it('selects the latest valid interaction for that child and ignores unrelated details', () => {
    const entries = [
      resultEntry('a', spawnDetails([interaction('child-1', 'checkpoint-1', 'success')])),
      resultEntry('b', {}),
      resultEntry('c', spawnDetails([{ ...interaction('child-2', 'other', 'success'), agent: 'explorer' }])),
      resultEntry('d', spawnDetails([interaction('child-1', 'checkpoint-2', 'aborted')])),
    ];

    expect(latestChildInteraction(entries, 'child-1')?.checkpointAfter).toBe('checkpoint-2');
    expect(latestChildInteraction(entries, 'child-2')?.checkpointAfter).toBe('other');
  });

  it('skips placeholders and keeps searching for a real interaction', () => {
    const real = interaction('child-1', 'checkpoint-1', 'success');
    const placeholder = childInteraction({
      childSessionId: 'child-1',
      childSessionFile: '',
      checkpointAfter: null,
      agent: 'unknown',
    });
    const entries = [resultEntry('real', spawnDetails([real])), resultEntry('placeholder', spawnDetails([placeholder]))];

    expect(latestChildInteraction(entries, 'child-1')).toBe(real);
    expect(latestChildInteraction([resultEntry('placeholder', spawnDetails([placeholder]))], 'child-1')).toBeUndefined();
  });

  it('returns undefined when the active branch has no usable interaction', () => {
    expect(latestChildInteraction([resultEntry('a', spawnDetails([interaction('other', 'x', 'success')]))], 'child-1')).toBeUndefined();
    expect(latestChildInteraction([resultEntry('x', spawnDetails([{ invalid: true }]))], 'child-1')).toBeUndefined();
    expect(latestChildInteraction([resultEntry('y', { subagentInteractions: [interaction('child-1', 'x', 'success')] })], 'child-1')).toBeUndefined();
  });
});

describe('indexLatestInteractions', () => {
  it('matches latestChildInteraction for every id, skipping placeholders', () => {
    const old = interaction('child-1', 'checkpoint-1', 'success');
    const newer = interaction('child-1', 'checkpoint-2', 'aborted');
    const other = interaction('child-2', 'other', 'success');
    const placeholder = childInteraction({ childSessionId: 'child-3', childSessionFile: '', checkpointAfter: null, agent: 'unknown' });
    const entries = [resultEntry('a', spawnDetails([old, other])), resultEntry('b', {}), resultEntry('c', spawnDetails([newer, placeholder]))];
    const index = indexLatestInteractions(entries);

    expect([...index.keys()].sort()).toEqual(['child-1', 'child-2']);
    for (const id of ['child-1', 'child-2', 'child-3']) expect(index.get(id)).toBe(latestChildInteraction(entries, id));
    expect(index.get('child-1')).toBe(newer);
  });

  it('treats prototype-like ids as ordinary keys', () => {
    const proto = interaction('__proto__', 'x', 'success');
    const index = indexLatestInteractions([resultEntry('a', spawnDetails([proto]))]);
    expect(index.get('__proto__')).toBe(proto);
    expect(index.get('constructor')).toBeUndefined();
  });
});

describe('capOutput single scan', () => {
  it('reports counts and cuts at the line limit without splitting', () => {
    const result = capOutput('a\nb\nc\nd', { maxLines: 2, maxBytes: 1000 });
    expect(result.content).toBe(`a\nb${TRUNCATION_MARKER}`);
    expect(result.reference).toEqual({ totalBytes: 7, totalLines: 4 });
  });

  it('cuts on a code point boundary for multibyte text', () => {
    const result = capOutput('é😀é😀é😀', { maxLines: 10, maxBytes: 7 });
    expect(result.content).toBe(`é😀${TRUNCATION_MARKER}`);
    expect(byteLength(result.content.replace(TRUNCATION_MARKER, ''))).toBeLessThanOrEqual(7);
  });

  it('keeps text exactly at both limits', () => {
    expect(capOutput('a\nb', { maxLines: 2, maxBytes: 3 }).truncated).toBe(false);
  });

  it('never splits a code point or exceeds the byte limit at any cut position', () => {
    const text = 'aé€😀b😀é';
    for (let maxBytes = 0; maxBytes <= Buffer.byteLength(text); maxBytes++) {
      const result = capOutput(text, { maxLines: 10, maxBytes });
      if (maxBytes === Buffer.byteLength(text)) {
        expect(result.truncated).toBe(false);
        continue;
      }
      const body = result.content.slice(0, result.content.length - TRUNCATION_MARKER.length);
      expect(result.content.endsWith(TRUNCATION_MARKER)).toBe(true);
      expect(body).not.toContain('\uFFFD');
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(maxBytes);
      expect(text.startsWith(body)).toBe(true);
      // Greedy: the next code point would not have fit.
      const next = [...text.slice(body.length)][0] as string;
      expect(Buffer.byteLength(body) + Buffer.byteLength(next)).toBeGreaterThan(maxBytes);
    }
  });

  it('handles a zero byte limit and non-finite byte limits', () => {
    expect(capOutput('😀😀', { maxLines: 5, maxBytes: 0 }).content).toBe(TRUNCATION_MARKER);
    expect(capOutput('😀😀', { maxLines: 5, maxBytes: Number.POSITIVE_INFINITY }).truncated).toBe(false);
  });
});
