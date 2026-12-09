import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

interface JsonReadOptions {
  onMalformed?: (error: Error) => void;
  allowBlank?: boolean;
}

export class RawDataParser {
  static isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  static asRecord(value: unknown): Record<string, unknown> | undefined {
    return RawDataParser.isRecord(value) ? value : undefined;
  }

  /** Return undefined for missing or malformed files; propagate other I/O errors. */
  static readJsonObject(filePath: string, options?: JsonReadOptions): Record<string, unknown> | undefined {
    let raw: string;
    try {
      raw = readFileSync(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }

    return RawDataParser.parseJsonObject(raw, options);
  }

  static async readJsonObjectAsync(filePath: string, options?: JsonReadOptions): Promise<Record<string, unknown> | undefined> {
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    return RawDataParser.parseJsonObject(raw, options);
  }

  private static parseJsonObject(raw: string, { onMalformed, allowBlank = false }: JsonReadOptions = {}): Record<string, unknown> | undefined {
    if (allowBlank && raw.trim() === '') return undefined;

    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      onMalformed?.(new SyntaxError('malformed JSON', { cause: error }));
      return undefined;
    }

    if (RawDataParser.isRecord(value)) return value;
    onMalformed?.(new TypeError('expected a JSON object'));
    return undefined;
  }
}
