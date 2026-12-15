import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import type { HarnessDefaultModel } from '../../schemas/p2p-council.config.schema.ts';
import { RawDataParser } from '../../utils/raw-data-parser.util.ts';

export interface PiDefaultModel {
  provider?: string;
  modelId?: string;
  reasoning?: string;
}

interface HarnessDefaultOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  homeDir?: string;
}

function readSettings(path: string): Record<string, unknown> {
  try {
    return RawDataParser.readJsonObject(path) ?? {};
  } catch {
    // Unreadable settings do not contribute defaults.
    return {};
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export function resolvePiDefaultModel({ cwd, env = process.env, homeDir = homedir() }: HarnessDefaultOptions = {}): PiDefaultModel {
  const agentDir = nonEmptyString(env.PI_CODING_AGENT_DIR) ?? join(homeDir, '.pi', 'agent');
  const global = readSettings(join(agentDir, 'settings.json'));
  const project = cwd ? readSettings(join(cwd, '.pi', 'settings.json')) : {};
  const provider = nonEmptyString(project.defaultProvider) ?? nonEmptyString(global.defaultProvider);
  const modelId = nonEmptyString(project.defaultModel) ?? nonEmptyString(global.defaultModel);
  const reasoning = nonEmptyString(project.defaultThinkingLevel) ?? nonEmptyString(global.defaultThinkingLevel);
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(modelId === undefined ? {} : { modelId }),
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}

export function resolveClaudeDefaultModel({ cwd, env = process.env, homeDir = homedir() }: HarnessDefaultOptions = {}): HarnessDefaultModel {
  const claudeDir = nonEmptyString(env.CLAUDE_CONFIG_DIR) ?? join(homeDir, '.claude');
  const global = readSettings(join(claudeDir, 'settings.json'));
  const project = cwd ? readSettings(join(cwd, '.claude', 'settings.json')) : {};
  const local = cwd ? readSettings(join(cwd, '.claude', 'settings.local.json')) : {};
  const model = nonEmptyString(env.ANTHROPIC_MODEL) ?? nonEmptyString(local.model) ?? nonEmptyString(project.model) ?? nonEmptyString(global.model);
  const effort =
    nonEmptyString(env.CLAUDE_CODE_EFFORT_LEVEL) ??
    nonEmptyString(local.effortLevel) ??
    nonEmptyString(project.effortLevel) ??
    nonEmptyString(global.effortLevel);
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}

/** Display only. Omitted launch options are resolved by Codex itself. */
export function resolveCodexDefaultModel({ env = process.env, homeDir = homedir() }: HarnessDefaultOptions = {}): HarnessDefaultModel {
  const dir = nonEmptyString(env.CODEX_HOME) ?? join(homeDir, '.codex');
  try {
    const config = parse(readFileSync(join(dir, 'config.toml'), 'utf8'));
    const model = nonEmptyString(config.model);
    const effort = nonEmptyString(config.model_reasoning_effort);
    return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
  } catch {
    return {};
  }
}

export function resolveGeminiDefaultModel({ homeDir = homedir() }: HarnessDefaultOptions = {}): HarnessDefaultModel {
  const global = readSettings(join(homeDir, '.gemini', 'antigravity-cli', 'settings.json'));
  const model = nonEmptyString(global.model);
  const effort = nonEmptyString(global.effort);
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}
