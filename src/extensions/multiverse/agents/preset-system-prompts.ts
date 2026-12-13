import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

export interface PresetPrompt {
  preset: string;
  section: string;
  body: string;
  filePath: string;
}

const FrontmatterSchema = z.strictObject({
  section: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  enabled: z.boolean(),
});

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/;

type ParsedPrompt = { kind: 'enabled'; section: string; body: string } | { kind: 'disabled' };

/** Strict parse; throws with a reason on any invalid input. */
export function parsePresetPrompt(source: string): ParsedPrompt {
  const match = FRONTMATTER_PATTERN.exec(source);
  if (!match) throw new Error('Expected YAML frontmatter delimited by ---.');
  const parsed = FrontmatterSchema.safeParse(parse(match[1] ?? ''));
  if (!parsed.success) throw new Error(parsed.error.issues.map(issue => `${issue.path.join('.') || 'frontmatter'}: ${issue.message}`).join('; '));
  if (!parsed.data.enabled) return { kind: 'disabled' };
  const body = (match[2] ?? '').trim();
  if (!body) throw new Error('Enabled prompt body must not be blank.');
  return { kind: 'enabled', section: parsed.data.section, body };
}

/**
 * Lists a source directory once, mapping exact file stems to paths. Preset names are never used to
 * build paths. Absent or unreadable directories yield an empty map (unreadable ones warn).
 */
function listPrompts(directory: string | undefined, warn: (key: string, message: string) => void): Map<string, string> {
  const files = new Map<string, string>();
  if (!directory) return files;
  try {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith('.md') && item.name.length > 3) files.set(item.name.slice(0, -3), path.join(directory, item.name));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warn(directory, `unable to list system prompts: ${String(error)}`);
  }
  return files;
}

export class PresetPromptCache {
  private readonly warned = new Set<string>();

  private constructor(
    private readonly prompts: ReadonlyMap<string, PresetPrompt>,
    private readonly notify: (message: string) => void,
  ) {}

  /**
   * Trusted project shadows global even when its file is disabled, invalid, or unreadable; global is
   * never a fallback then. An omitted project directory means untrusted and is never read.
   */
  static load(input: {
    presetNames: readonly string[];
    projectDirectory?: string;
    globalDirectory?: string;
    warn: (message: string) => void;
  }): PresetPromptCache {
    const prompts = new Map<string, PresetPrompt>();
    const cache = new PresetPromptCache(prompts, input.warn);
    const presets = [...new Set(input.presetNames)].filter(name => name !== '');
    if (presets.length === 0) return cache;
    const warnList = (key: string, message: string) => cache.warnOnce(key, 'list', `${key}: ${message}`);
    const projectFiles = listPrompts(input.projectDirectory, warnList);
    let globalFiles: Map<string, string> | undefined;
    for (const preset of presets) {
      // Project match shadows global before any global listing is needed.
      let filePath = projectFiles.get(preset);
      if (!filePath) {
        globalFiles ??= listPrompts(input.globalDirectory, warnList);
        filePath = globalFiles.get(preset);
      }
      if (!filePath) continue;
      try {
        const parsed = parsePresetPrompt(readFileSync(filePath, 'utf8'));
        if (parsed.kind === 'enabled') prompts.set(preset, { preset, section: parsed.section, body: parsed.body, filePath });
      } catch (error) {
        cache.warnOnce(filePath, 'invalid', `${filePath}: invalid preset system prompt: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return cache;
  }

  /** The enabled prompt for a preset, or undefined when absent, disabled, or invalid. */
  get(preset: string): PresetPrompt | undefined {
    return this.prompts.get(preset);
  }

  /** Emit a warning at most once per file and reason for this activation; returns whether it was emitted. */
  warnOnce(filePath: string, reason: string, message: string): boolean {
    const key = `${filePath}\0${reason}`;
    if (this.warned.has(key)) return false;
    this.warned.add(key);
    this.notify(message);
    return true;
  }
}
