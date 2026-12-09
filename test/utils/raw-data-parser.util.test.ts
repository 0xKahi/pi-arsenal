import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RawDataParser } from '../../src/utils/raw-data-parser.util.ts';

test('RawDataParser.isRecord accepts objects but not arrays, null, or primitives', () => {
  expect(RawDataParser.isRecord({})).toBe(true);
  expect(RawDataParser.isRecord(Object.create(null))).toBe(true);
  for (const value of [[], null, undefined, 'text', 42, false, () => {}]) {
    expect(RawDataParser.isRecord(value)).toBe(false);
    expect(RawDataParser.asRecord(value)).toBeUndefined();
  }
});

describe('RawDataParser.readJsonObject', () => {
  let dir: string;
  let filePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'arsenal-json-'));
    filePath = join(dir, 'config.json');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('returns the parsed object', () => {
    writeFileSync(filePath, '{"key":[1]}');
    expect(RawDataParser.readJsonObject(filePath)).toEqual({ key: [1] });
  });

  test('returns undefined for a missing file without notifying onMalformed', () => {
    const onMalformed = mock();
    expect(RawDataParser.readJsonObject(filePath, { onMalformed })).toBeUndefined();
    expect(onMalformed).not.toHaveBeenCalled();
  });

  test.each([
    ['{broken', SyntaxError],
    ['', SyntaxError],
    ['[]', TypeError],
    ['null', TypeError],
    ['42', TypeError],
  ] as const)('reports malformed or non-object JSON %j', (raw, errorType) => {
    writeFileSync(filePath, raw);
    const onMalformed = mock();
    expect(RawDataParser.readJsonObject(filePath)).toBeUndefined();
    expect(RawDataParser.readJsonObject(filePath, { onMalformed })).toBeUndefined();
    expect(onMalformed).toHaveBeenCalledTimes(1);
    expect(onMalformed).toHaveBeenCalledWith(expect.any(errorType));
  });

  test('can treat blank files as missing', () => {
    writeFileSync(filePath, ' \n ');
    const onMalformed = mock();
    expect(RawDataParser.readJsonObject(filePath, { allowBlank: true, onMalformed })).toBeUndefined();
    expect(onMalformed).not.toHaveBeenCalled();
  });

  test('propagates read errors other than ENOENT', () => {
    const onMalformed = mock();
    expect(() => RawDataParser.readJsonObject(dir, { onMalformed })).toThrow(expect.objectContaining({ code: 'EISDIR' }));
    expect(onMalformed).not.toHaveBeenCalled();
  });
});
