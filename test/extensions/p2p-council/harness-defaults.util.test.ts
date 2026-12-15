import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveClaudeDefaultModel, resolveCodexDefaultModel, resolveGeminiDefaultModel, resolvePiDefaultModel } from '../../../src/extensions/p2p-council/harness-defaults.util.ts';

describe('harness model defaults', () => {
  let root: string;
  let homeDir: string;
  let cwd: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'harness-defaults-'));
    homeDir = join(root, 'home');
    cwd = join(root, 'project');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeSettings(path: string, contents: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }

  test('Pi project settings override the configured global directory field by field', () => {
    const agentDir = join(root, 'agent');
    writeSettings(join(homeDir, '.pi', 'agent', 'settings.json'), '{"defaultProvider":"home-provider"}');
    writeSettings(
      join(agentDir, 'settings.json'),
      '{"defaultProvider":" openai ","defaultModel":" global-model ","defaultThinkingLevel":" low "}',
    );
    writeSettings(join(cwd, '.pi', 'settings.json'), '{"defaultProvider":"  ","defaultModel":" project-model ","defaultThinkingLevel":42}');

    const env = { PI_CODING_AGENT_DIR: ` ${agentDir} ` };
    expect(resolvePiDefaultModel({ homeDir, env })).toEqual({ provider: 'openai', modelId: 'global-model', reasoning: 'low' });
    expect(resolvePiDefaultModel({ cwd, homeDir, env })).toEqual({ provider: 'openai', modelId: 'project-model', reasoning: 'low' });
    expect(resolvePiDefaultModel({ homeDir, env: { PI_CODING_AGENT_DIR: ' ' } })).toEqual({ provider: 'home-provider' });
  });

  test('Claude applies global, project, local, and environment precedence independently for each field', () => {
    const claudeDir = join(root, 'claude');
    writeSettings(join(homeDir, '.claude', 'settings.json'), '{"model":"home-model"}');
    writeSettings(join(claudeDir, 'settings.json'), '{"model":" global-model ","effortLevel":" low "}');
    const env = { CLAUDE_CONFIG_DIR: ` ${claudeDir} ` };
    const options = { cwd, homeDir, env };
    expect(resolveClaudeDefaultModel(options)).toEqual({ model: 'global-model', effort: 'low' });

    writeSettings(join(cwd, '.claude', 'settings.json'), '{"model":" project-model ","effortLevel":" medium "}');
    expect(resolveClaudeDefaultModel(options)).toEqual({ model: 'project-model', effort: 'medium' });

    writeSettings(join(cwd, '.claude', 'settings.local.json'), '{"model":" ","effortLevel":" high "}');
    expect(resolveClaudeDefaultModel(options)).toEqual({ model: 'project-model', effort: 'high' });

    writeSettings(join(cwd, '.claude', 'settings.local.json'), '{"model":" local-model ","effortLevel":" high "}');
    expect(resolveClaudeDefaultModel(options)).toEqual({ model: 'local-model', effort: 'high' });
    expect(resolveClaudeDefaultModel({ ...options, env: { ...env, ANTHROPIC_MODEL: ' env-model ', CLAUDE_CODE_EFFORT_LEVEL: ' ' } })).toEqual({
      model: 'env-model',
      effort: 'high',
    });
    expect(resolveClaudeDefaultModel({ ...options, env: { ...env, CLAUDE_CODE_EFFORT_LEVEL: ' max ' } })).toEqual({
      model: 'local-model',
      effort: 'max',
    });
    expect(resolveClaudeDefaultModel({ homeDir, env: { CLAUDE_CONFIG_DIR: ' ' } })).toEqual({ model: 'home-model' });
  });

  test('Codex reads independent top-level TOML defaults from CODEX_HOME or ~/.codex', () => {
    writeSettings(join(homeDir, '.codex', 'config.toml'), 'model = "home"');
    expect(resolveCodexDefaultModel({ homeDir, env: {} })).toEqual({ model: 'home' });
    expect(resolveCodexDefaultModel({ homeDir, env: { CODEX_HOME: ' ' } })).toEqual({ model: 'home' });
    const options = { homeDir, env: { CODEX_HOME: cwd } };
    const settings = join(cwd, 'config.toml');
    expect(resolveCodexDefaultModel(options)).toEqual({});
    writeSettings(settings, 'model_reasoning_effort = "low"');
    expect(resolveCodexDefaultModel(options)).toEqual({ effort: 'low' });
    writeSettings(settings, 'model = "gpt-x"\nmodel_reasoning_effort = "high"');
    expect(resolveCodexDefaultModel(options)).toEqual({ model: 'gpt-x', effort: 'high' });
    for (const toml of ['model = [', 'model = " "\nmodel_reasoning_effort = 3\n[profiles.x]\nmodel = "nested"']) {
      writeSettings(settings, toml);
      expect(resolveCodexDefaultModel(options)).toEqual({});
    }
  });

  test('Gemini reads and trims model and effort from Antigravity CLI home settings', () => {
    const settings = join(homeDir, '.gemini', 'antigravity-cli', 'settings.json');
    writeSettings(settings, '{"model":" gemini-3-pro ","effort":" high "}');
    expect(resolveGeminiDefaultModel({ homeDir })).toEqual({ model: 'gemini-3-pro', effort: 'high' });

    writeSettings(settings, '{"model":" ","effort":" low "}');
    expect(resolveGeminiDefaultModel({ homeDir })).toEqual({ effort: 'low' });

    writeSettings(settings, '{"model":"gemini-3-pro","effort":42}');
    expect(resolveGeminiDefaultModel({ homeDir })).toEqual({ model: 'gemini-3-pro' });
  });

  test('Gemini ignores missing, malformed, and non-object settings', () => {
    const settings = join(homeDir, '.gemini', 'antigravity-cli', 'settings.json');
    expect(resolveGeminiDefaultModel({ homeDir })).toEqual({});
    for (const contents of ['{', 'null', '[]']) {
      writeSettings(settings, contents);
      expect(resolveGeminiDefaultModel({ homeDir })).toEqual({});
    }
  });

  test('ignores missing, malformed, and non-object settings', () => {
    const options = { cwd, homeDir, env: {} };
    expect(resolvePiDefaultModel(options)).toEqual({});
    expect(resolveClaudeDefaultModel(options)).toEqual({});

    writeSettings(join(homeDir, '.pi', 'agent', 'settings.json'), '{"defaultModel":"pi-model"}');
    writeSettings(join(cwd, '.pi', 'settings.json'), '{');
    writeSettings(join(homeDir, '.claude', 'settings.json'), '{"model":"claude-model"}');
    writeSettings(join(cwd, '.claude', 'settings.json'), 'null');
    writeSettings(join(cwd, '.claude', 'settings.local.json'), '[');
    expect(resolvePiDefaultModel(options)).toEqual({ modelId: 'pi-model' });
    expect(resolveClaudeDefaultModel(options)).toEqual({ model: 'claude-model' });
  });
});
