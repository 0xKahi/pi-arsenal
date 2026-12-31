import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigLoader, type ConfigResolver } from '../../src/config/config-loader';
import { ConfigPartialSchema, ConfigSchema } from '../../src/schemas/config.schema';

const createCtx = (trusted: boolean, cwd: string) => ({
  cwd,
  isProjectTrusted: () => trusted,
});

const createResolver = (globalPath?: string, projectPath?: string): ConfigResolver => ({
  findExtensionConfig: input => {
    if (input.type === 'global') return { exists: Boolean(globalPath), path: globalPath ?? '' };
    return { exists: Boolean(projectPath), path: projectPath ?? '' };
  },
});

describe('ConfigLoader', () => {
  let tmpDir: string;
  let globalPath: string;
  let projectPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(tmpdir(), 'pi-arsenal-config-'));
    globalPath = path.join(tmpDir, 'global-config.json');
    projectPath = path.join(tmpDir, 'project-config.json');
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('uses defaults when no configuration files exist', () => {
    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver());
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.ask_user).toEqual({ enabled: false });
    expect(result.config.tmux_popup).toEqual({
      enabled: false,
      width: 50,
      height: 50,
      fileCommand: 'nvim',
    });
    expect(result.config.p2p_council).toEqual({
      enabled: false,
      layout: 'inline',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
    });
    expect(result.config.multiverse).toEqual({
      enabled: false,
      defaultAgent: 'default',
      maxConcurrency: 5,
      subagents: {
        explorer: { enabled: true },
        fixer: { enabled: true },
        visualizer: { enabled: true },
      },
    });
  });

  it.each(['full', 'compact'])('loads global widget view %s without enabling council', default_view => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { widget: { default_view } } }));
    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.widget.default_view).toBe(default_view);
    expect(result.config.p2p_council.enabled).toBe(false);
  });

  it.each([
    [{}, 'compact'],
    [{ widget: {} }, 'compact'],
    [{ widget: { default_view: 'full' } }, 'full'],
  ] as const)('inherits or overrides global widget view from trusted project %p', (project, expected) => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { widget: { default_view: 'compact' } } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: project }));
    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.widget.default_view).toBe(expected);
    expect(result.config.p2p_council.enabled).toBe(false);
  });

  it.each(['full', 'compact'])('loads trusted project-only widget view %s without enabling council', default_view => {
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { widget: { default_view } } }));
    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(undefined, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.widget.default_view).toBe(default_view);
    expect(result.config.p2p_council.enabled).toBe(false);
  });

  it.each(['full', 'mini'])('ignores untrusted project widget view %s', default_view => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { widget: { default_view: 'compact' } } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { widget: { default_view } } }));
    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.widget.default_view).toBe('compact');
  });

  it.each(['global', 'project'])('rejects invalid %s widget view and identifies its field path', layer => {
    const filePath = layer === 'global' ? globalPath : projectPath;
    writeFileSync(filePath, JSON.stringify({ p2p_council: { widget: { default_view: 'mini' } } }));
    const result = ConfigLoader.load(
      createCtx(true, tmpDir),
      layer === 'global' ? createResolver(globalPath) : createResolver(undefined, projectPath),
    );
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toContain(filePath);
    expect(result.error).toContain('"p2p_council",\n      "widget",\n      "default_view"');
  });

  it('initializes one shared provider for extensions', () => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { enabled: true }, p2p_council: { enabled: true, layout: 'overlay' } }));
    const loader = new ConfigLoader();

    const result = loader.initializeConfig(createCtx(false, tmpDir), createResolver(globalPath));

    expect(result.success).toBe(true);
    expect(loader.getTmuxPopup().enabled).toBe(true);
    expect(loader.getP2pCouncil()).toEqual({
      enabled: true,
      layout: 'overlay',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
    });
    expect(loader.getMultiverse().enabled).toBe(false);
  });

  it('resets the shared provider to defaults when reinitialization fails', () => {
    const loader = new ConfigLoader();
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { enabled: true } }));
    loader.initializeConfig(createCtx(false, tmpDir), createResolver(globalPath));
    writeFileSync(globalPath, '{ invalid');

    const result = loader.initializeConfig(createCtx(false, tmpDir), createResolver(globalPath));

    expect(result.success).toBe(false);
    expect(loader.getP2pCouncil().enabled).toBe(false);
  });

  it('applies global configuration overrides', () => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { enabled: true, width: 80 } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.tmux_popup).toEqual({
      enabled: true,
      width: 80,
      height: 50,
      fileCommand: 'nvim',
    });
  });

  it('layers p2p-council layout project configuration over global', () => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { enabled: false, layout: 'inline' } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { enabled: true, layout: 'overlay' } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council).toEqual({
      enabled: true,
      layout: 'overlay',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
    });
  });

  it('deep-merges trusted project councilLayout float settings over global values', () => {
    writeFileSync(
      globalPath,
      JSON.stringify({ p2p_council: { councilLayout: { layout: 'float', float: { width: 0.8, height: 0.6, layout: 'horizontal' } } } }),
    );
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { councilLayout: { float: { width: 0.5 } } } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.councilLayout).toEqual({
      layout: 'float',
      float: { width: 0.5, height: 0.6, layout: 'horizontal' },
    });
  });

  it.each(['snap-left', 'snap-right'])('resolves %s globally without dimensions', layout => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { councilLayout: { layout: 'float', float: { layout } } } }));
    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (result.success) expect(result.config.p2p_council.councilLayout.float.layout).toBe(layout);
  });

  it.each(['snap-left', 'snap-right'] as const)('only accepts %s from trusted projects and retains global float settings', layout => {
    const float = { width: 0.8, height: 0.6, layout: 'vertical' } as const;
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { councilLayout: { layout: 'float', float } } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { councilLayout: { float: { layout } } } }));
    for (const trusted of [true, false]) {
      const result = ConfigLoader.load(createCtx(trusted, tmpDir), createResolver(globalPath, projectPath));
      expect(result.success).toBe(true);
      if (result.success)
        expect(result.config.p2p_council.councilLayout).toEqual({ layout: 'float', float: { ...float, layout: trusted ? layout : 'vertical' } });
    }
  });

  it('ignores councilLayout overrides from an untrusted project', () => {
    const councilLayout = { layout: 'float', float: { width: 0.8, height: 0.6, layout: 'horizontal' } } as const;
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { councilLayout } }));
    writeFileSync(
      projectPath,
      JSON.stringify({ p2p_council: { councilLayout: { layout: 'default', float: { width: 0.5, height: 0.4, layout: 'vertical' } } } }),
    );

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.councilLayout).toEqual(councilLayout);
  });

  it.each([
    { layout: 'invalid' },
    { float: { layout: 'invalid' } },
    { float: { width: 0 } },
    { float: { width: 1.1 } },
    { float: { height: 0 } },
    { float: { height: 1.1 } },
  ])('rejects invalid trusted project councilLayout overrides: %p', councilLayout => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { councilLayout: { layout: 'float' } } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { councilLayout } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toContain(`Invalid configuration in ${projectPath}`);
    expect(result.error).toContain('"p2p_council"');
    expect(result.error).toContain('"councilLayout"');
  });

  it('merges trusted project variant maps and replaces entries with the same name', () => {
    const globalVariants = {
      pi: {
        fast: { provider: 'openai', modelId: 'fast', multiversePreset: 'member-only' },
        shared: { provider: 'openai', modelId: 'old', reasoning: 'low', multiversePreset: 'global-lineup' },
      },
      claude: { fast: { effort: 'low' }, shared: { model: 'old', effort: 'high' } },
      gemini: { fast: { effort: 'low' }, shared: { model: 'old', effort: 'high' } },
      codex: { fast: { effort: 'low' }, review: { model: 'old', effort: 'none' } },
    } as const;
    const projectVariants = {
      pi: { deep: { provider: 'anthropic', modelId: 'deep' }, shared: { provider: 'anthropic', modelId: 'new' } },
      claude: { deep: { effort: 'max' }, shared: { model: 'new' } },
      gemini: { deep: { effort: 'high' }, shared: { model: 'new' } },
      codex: { review: { effort: 'high' } },
    } as const;
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { externalHarnesses: ['claude'], variants: globalVariants } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { variants: projectVariants } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.externalHarnesses).toEqual(['claude']);
    expect(result.config.p2p_council.variants.pi).toEqual({ fast: globalVariants.pi.fast, ...projectVariants.pi });
    expect(result.config.p2p_council.variants.claude).toEqual({ fast: globalVariants.claude.fast, ...projectVariants.claude });
    expect(result.config.p2p_council.variants.gemini).toEqual({ fast: globalVariants.gemini.fast, ...projectVariants.gemini });
    expect(result.config.p2p_council.variants.codex).toEqual({ fast: globalVariants.codex.fast, review: { effort: 'high' } });
    expect(result.config.p2p_council.variants.codex.review).not.toHaveProperty('model');
    expect(result.config.p2p_council.externalHarnesses).not.toContain('codex');
  });

  it('keeps the other variant map when a trusted project overrides only one map and clears external harnesses', () => {
    const claude = { fast: { model: 'haiku' } };
    const pi = { fast: { provider: 'openai', modelId: 'fast' } };
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { externalHarnesses: ['claude'], variants: { claude } } }));
    writeFileSync(projectPath, JSON.stringify({ p2p_council: { externalHarnesses: [], variants: { pi } } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.externalHarnesses).toEqual([]);
    expect(result.config.p2p_council.variants).toEqual({ pi, claude, gemini: {}, codex: {} });
  });

  it('ignores variant and external harness overrides from an untrusted project', () => {
    const variants = { pi: { fast: { provider: 'openai', modelId: 'fast' } }, claude: { fast: { model: 'haiku' } } };
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { externalHarnesses: ['claude'], variants } }));
    writeFileSync(
      projectPath,
      JSON.stringify({
        p2p_council: {
          externalHarnesses: [],
          variants: { pi: { fast: { provider: 'openai', modelId: 'other' } }, claude: { fast: { model: 'opus' } } },
        },
      }),
    );

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.externalHarnesses).toEqual(['claude']);
    expect(result.config.p2p_council.variants).toEqual({ ...variants, gemini: {}, codex: {} });
  });

  it.each([
    [{ externalHarnesses: ['pi'] }, ['externalHarnesses', 'claude']],
    [{ variants: { pi: { fast: { modelId: 'fast' } } } }, ['variants', 'pi', 'fast', 'provider', 'expected string']],
  ])('rejects invalid p2p-council overrides: %p', (p2p_council, errorParts) => {
    writeFileSync(projectPath, JSON.stringify({ p2p_council }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(undefined, projectPath));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toContain(`Invalid configuration in ${projectPath}`);
    expect(result.error).toContain('"p2p_council"');
    for (const part of errorParts) expect(result.error).toContain(part);
  });

  it('does not treat the legacy p2p_hub key as an activation alias', () => {
    writeFileSync(globalPath, JSON.stringify({ p2p_hub: { enabled: true, layout: 'overlay' } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council).toEqual({
      enabled: false,
      layout: 'inline',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
    });
    expect(result.config).not.toHaveProperty('p2p_hub');
  });

  it('rejects an invalid p2p-council layout', () => {
    writeFileSync(globalPath, JSON.stringify({ p2p_council: { layout: 'floating' } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toContain('layout');
    expect(result.error).toContain('inline');
    expect(result.error).toContain('overlay');
  });

  it('rejects a non-boolean ask_user.enabled', () => {
    writeFileSync(globalPath, JSON.stringify({ ask_user: { enabled: 'true' } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toContain('"ask_user"');
    expect(result.error).toContain('"enabled"');
    expect(result.error).toContain('expected boolean');
  });

  it('lets a trusted project enable ask_user over a global false', () => {
    writeFileSync(globalPath, JSON.stringify({ ask_user: { enabled: false } }));
    writeFileSync(projectPath, JSON.stringify({ ask_user: { enabled: true } }));
    const loader = new ConfigLoader();

    const result = loader.initializeConfig(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    expect(loader.getAskUser().enabled).toBe(true);
  });

  it('ignores ask_user settings in an untrusted project', () => {
    writeFileSync(projectPath, JSON.stringify({ ask_user: { enabled: true } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(undefined, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.ask_user.enabled).toBe(false);
  });

  it('accepts the README ask_user configuration example', () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    const example = readme.split('## `ask_user` tool')[1]?.match(/```json\s*([\s\S]*?)```/)?.[1];
    const partial = ConfigPartialSchema.parse(JSON.parse(example ?? ''));
    expect(ConfigSchema.parse(partial).ask_user.enabled).toBe(true);
  });

  it('fails when dimensions are out of bounds', () => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { width: 200 } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(false);
  });

  it('layers trusted project configuration over global', () => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { enabled: true, height: 60 } }));
    writeFileSync(projectPath, JSON.stringify({ tmux_popup: { width: 75 } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.tmux_popup).toEqual({
      enabled: true,
      width: 75,
      height: 60,
      fileCommand: 'nvim',
    });
  });

  it('ignores project configuration when project is untrusted', () => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { enabled: true } }));
    writeFileSync(projectPath, JSON.stringify({ tmux_popup: { enabled: false, width: 30 } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.tmux_popup.enabled).toBe(true);
    expect(result.config.tmux_popup.width).toBe(50);
  });

  it('deep-merges trusted project subagent model settings over global values', () => {
    writeFileSync(
      globalPath,
      JSON.stringify({
        multiverse: {
          enabled: true,
          maxConcurrency: 7,
          subagents: { explorer: { enabled: true, model: { provider: 'openai', modelId: 'one', reasoning: 'high' } } },
        },
      }),
    );
    writeFileSync(projectPath, JSON.stringify({ multiverse: { subagents: { explorer: { model: { modelId: 'two' } } } } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.enabled).toBe(true);
    expect(result.config.multiverse.maxConcurrency).toBe(7);
    expect(result.config.multiverse.subagents.explorer?.model).toEqual({
      provider: 'openai',
      modelId: 'two',
      reasoning: 'high',
    });
    expect(result.config.multiverse.subagents.fixer?.enabled).toBe(true);
  });

  it('merges arbitrary agent names without treating configuration as registration', () => {
    writeFileSync(
      globalPath,
      JSON.stringify({
        multiverse: {
          enabled: true,
          subagents: {
            researcher: { enabled: false, model: { provider: 'custom', modelId: 'old' } },
          },
        },
      }),
    );
    writeFileSync(
      projectPath,
      JSON.stringify({
        multiverse: {
          subagents: {
            researcher: { model: { modelId: 'new' } },
            reviewer: { model: { reasoning: 'low' } },
          },
        },
      }),
    );
    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.subagents.researcher).toEqual({ enabled: false, model: { provider: 'custom', modelId: 'new' } });
    expect(result.config.multiverse.subagents.reviewer).toEqual({ enabled: true, model: { reasoning: 'low' } });
    expect(result.warnings).toEqual([]);
  });

  it.each([0, 11, 1.5])('isolates an invalid Multiverse concurrency value %p', maxConcurrency => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { enabled: true }, multiverse: { enabled: true, maxConcurrency } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.tmux_popup.enabled).toBe(true);
    expect(result.config.multiverse.enabled).toBe(false);
    expect(result.warnings.join('\n')).toContain('maxConcurrency');
  });

  it('rejects unknown per-subagent fields and disables only Multiverse', () => {
    writeFileSync(
      globalPath,
      JSON.stringify({ p2p_council: { enabled: true }, multiverse: { enabled: true, subagents: { fixer: { concurrency: 2 } } } }),
    );

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.p2p_council.enabled).toBe(true);
    expect(result.config.multiverse.enabled).toBe(false);
    expect(result.warnings.join('\n')).toContain('concurrency');
  });

  it('identifies an unknown subagent reasoning level without disabling unrelated features', () => {
    writeFileSync(
      globalPath,
      JSON.stringify({ tmux_popup: { enabled: true }, multiverse: { subagents: { explorer: { model: { reasoning: 'extreme' } } } } }),
    );

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.tmux_popup.enabled).toBe(true);
    expect(result.config.multiverse.enabled).toBe(false);
    expect(result.warnings.join('\n')).toContain('reasoning');
    expect(result.warnings.join('\n')).toContain('extreme');
  });

  it('deep-merges trusted project preset model fields and retains sibling presets and agents', () => {
    writeFileSync(
      globalPath,
      JSON.stringify({
        multiverse: {
          defaultPreset: 'global',
          presets: {
            global: {
              fixer: { provider: 'openai', modelId: 'one', reasoning: 'low' },
              explorer: { modelId: 'explore' },
            },
            retained: { visualizer: { provider: 'anthropic' } },
          },
        },
      }),
    );
    writeFileSync(
      projectPath,
      JSON.stringify({
        multiverse: {
          defaultPreset: 'global',
          presets: {
            global: { fixer: { reasoning: 'high' }, reviewer: {} },
            retained: {},
            project: {},
          },
        },
      }),
    );

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.defaultPreset).toBe('global');
    expect(result.config.multiverse.presets).toEqual({
      global: {
        fixer: { provider: 'openai', modelId: 'one', reasoning: 'high' },
        explorer: { modelId: 'explore' },
        reviewer: {},
      },
      retained: { visualizer: { provider: 'anthropic' } },
      project: {},
    });
  });

  it('deep-merges prototype-like preset and agent names without polluting prototypes', () => {
    writeFileSync(
      globalPath,
      '{"multiverse":{"presets":{"constructor":{"constructor":{"provider":"global"}},"__proto__":{"fixer":{"provider":"ignored"}}}}}',
    );
    writeFileSync(
      projectPath,
      '{"multiverse":{"presets":{"constructor":{"constructor":{"modelId":"project"}},"__proto__":{"fixer":{"modelId":"ignored"}}}}}',
    );

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    const presets = result.config.multiverse.presets ?? {};
    const prototypeLikePreset = Object.getOwnPropertyDescriptor(presets, 'constructor')?.value;
    expect(Object.getOwnPropertyDescriptor(prototypeLikePreset ?? {}, 'constructor')?.value).toEqual({ provider: 'global', modelId: 'project' });
    // `__proto__` names are dropped during parsing rather than reaching any prototype.
    expect(Object.hasOwn(presets, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(presets)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).fixer).toBeUndefined();
  });

  it('allows a project defaultPreset to reference a globally defined preset', () => {
    writeFileSync(globalPath, JSON.stringify({ multiverse: { defaultPreset: 'other', presets: { smart: {}, other: {} } } }));
    writeFileSync(projectPath, JSON.stringify({ multiverse: { defaultPreset: 'smart' } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.defaultPreset).toBe('smart');
    expect(result.config.multiverse.presets).toEqual({ smart: {}, other: {} });
  });

  it('ignores untrusted project presets and defaultPreset', () => {
    writeFileSync(globalPath, JSON.stringify({ multiverse: { defaultPreset: 'global', presets: { global: {} } } }));
    writeFileSync(projectPath, JSON.stringify({ multiverse: { defaultPreset: 'project', presets: { project: {} } } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.defaultPreset).toBe('global');
    expect(result.config.multiverse.presets).toEqual({ global: {} });
  });

  it.each([
    ['a project true overrides a global false', { enabled: true }, { modelId: 'global', enabled: true }],
    ['a project model-only patch keeps the global false', { reasoning: 'high' }, { modelId: 'global', enabled: false, reasoning: 'high' }],
    ['an empty project entry keeps the global false', {}, { modelId: 'global', enabled: false }],
  ])('layers preset availability: %s', (_name, patch, expected) => {
    writeFileSync(globalPath, JSON.stringify({ multiverse: { presets: { smart: { visualizer: { modelId: 'global', enabled: false } } } } }));
    writeFileSync(projectPath, JSON.stringify({ multiverse: { presets: { smart: { visualizer: patch } } } }));

    const result = ConfigLoader.load(createCtx(true, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.warnings).toEqual([]);
    expect(result.config.multiverse.presets?.smart?.visualizer).toEqual(expected as object);
  });

  it('ignores preset availability from an untrusted project', () => {
    writeFileSync(globalPath, JSON.stringify({ multiverse: { presets: { smart: { visualizer: { enabled: false } } } } }));
    writeFileSync(projectPath, JSON.stringify({ multiverse: { presets: { smart: { visualizer: { enabled: true } } } } }));

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath, projectPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.presets?.smart?.visualizer).toEqual({ enabled: false });
  });

  it('accepts missing preset references and isolates invalid preset blocks', () => {
    writeFileSync(globalPath, JSON.stringify({ tmux_popup: { enabled: true }, multiverse: { defaultPreset: 'missing' } }));
    let result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.multiverse.defaultPreset).toBe('missing');

    writeFileSync(
      globalPath,
      JSON.stringify({ tmux_popup: { enabled: true }, multiverse: { presets: { smart: { fixer: { reasoning: 'invalid' } } } } }),
    );
    result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.config.tmux_popup.enabled).toBe(true);
    expect(result.config.multiverse.enabled).toBe(false);
    expect(result.warnings.join('\n')).toContain('reasoning');
  });

  it('fails on malformed configuration', () => {
    writeFileSync(globalPath, '{ not valid json');

    const result = ConfigLoader.load(createCtx(false, tmpDir), createResolver(globalPath));
    expect(result.success).toBe(false);
  });
});
