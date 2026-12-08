import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface PiDefaultModel {
  provider?: string;
  modelId?: string;
  reasoning?: string;
}

export interface ClaudeDefaultModel {
  model?: string;
  effort?: string;
}

export interface GeminiDefaultModel {
  model?: string;
  effort?: string;
}

export interface HarnessDefaultOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  homeDir?: string;
}

function readSettings(path: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Missing or malformed settings do not contribute defaults.
  }
  return {};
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

export function resolveClaudeDefaultModel({ cwd, env = process.env, homeDir = homedir() }: HarnessDefaultOptions = {}): ClaudeDefaultModel {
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

export function resolveGeminiDefaultModel({ homeDir = homedir() }: HarnessDefaultOptions = {}): GeminiDefaultModel {
  const global = readSettings(join(homeDir, '.gemini', 'antigravity-cli', 'settings.json'));
  const model = nonEmptyString(global.model);
  const effort = nonEmptyString(global.effort);
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}
