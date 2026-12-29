import { describe, expect, it } from 'bun:test';
import type { SubagentDefinition } from '../../../../src/extensions/multiverse/agents/subagent-definition.ts';
import { buildMegamindPrompt } from '../../../../src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts';
import { MAX_SPAWN_TASKS } from '../../../../src/extensions/multiverse/tools/spawn/spawn.schema.ts';

const definition = (name: string): SubagentDefinition => ({
  name,
  tools: ['read'],
  skills: [],
  metadata: [`Lane: ${name} lane`],
  prompt: `${name} child-only prompt`,
  filePath: `/${name}.md`,
});

describe('buildMegamindPrompt', () => {
  it('instructs direct work instead of advertising an empty roster', () => {
    const prompt = buildMegamindPrompt([], 3);
    expect(prompt).toContain('<subagents>\nNo subagents are available. Execute tasks directly and do not call `spawn`.\n</subagents>');
    expect(prompt).not.toContain('<name>');
    expect(buildMegamindPrompt([definition('fixer')], 3)).not.toContain('No subagents are available');
  });

  it('assembles approved sections around arbitrary roster names and their metadata', () => {
    const prompt = buildMegamindPrompt([definition('researcher'), definition('reviewer')], 3);
    expect(prompt).toStartWith('\nYou are a workflow manager for coding work.');
    expect(prompt).toContain('<name>researcher</name>');
    expect(prompt).toContain('     - Lane: researcher lane');
    expect(prompt.indexOf('<name>researcher</name>')).toBeLessThan(prompt.indexOf('<name>reviewer</name>'));
    expect(prompt.indexOf('</available_agents>')).toBeLessThan(prompt.indexOf('<workflow>\n'));
    expect(prompt).toContain('<spawn_tool_guide>');
    expect(prompt).not.toContain('child-only prompt');
    expect(prompt).toContain('<tools>read</tools>');
  });

  it('gates delegation on material benefit and keeps coupled work in one lane', () => {
    const prompt = buildMegamindPrompt([], 3);
    const gate = prompt.split('<delegation_gate>')[1]?.split('</delegation_gate>')[0] ?? '';
    for (const rule of [
      'Before implementation-level discovery, evaluate whether delegation provides a material advantage over direct execution',
      'Context gained during discovery is not, by itself, a reason to keep otherwise delegatable work.',
      'Context isolation:',
      'Real parallel speedup:',
      'Specialist fit:',
      'Continuity:',
      'Execute directly when the work is small',
      'Independence is a prerequisite for parallel delegation, not sufficient justification for it.',
      'Each additional agent must provide a material benefit.',
      'no shared files, no interface being designed in the same pass, and no required ordering',
      'including implementation with its tests',
      'unless independent validation offers a material benefit',
      'When delegation efficiency conflicts with maximizing parallelism, prioritize efficiency.',
      'Substantial, decomposable work still belongs with specialists',
    ]) {
      expect(gate).toContain(rule);
    }
    expect(prompt).toContain('correctness first, then total cost (tokens + coordination + integration), then wall-clock speed');
  });

  it('makes metadata binding and enforces lane fitness even for read-only agents with bash', () => {
    const explorer = {
      ...definition('explorer'),
      tools: ['read', 'bash'],
      metadata: ['Permissions: read_only', 'USE WHEN: Broad discovery', 'AVOID WHEN: About to edit the file'],
    };
    const prompt = buildMegamindPrompt([explorer], 3);
    const subagents = prompt.split('<subagents>')[1]?.split('</subagents>')[0] ?? '';
    const fitness = prompt.split('<lane_fitness>')[1]?.split('</lane_fitness>')[0] ?? '';
    expect(subagents).toContain('Agent metadata is binding: Permissions override the tools list, and AVOID WHEN rules are hard exclusions.');
    expect(subagents).toContain('<tools>read, bash</tools>');
    expect(subagents).toContain('Permissions: read_only');
    for (const rule of [
      'Before assigning or continuing a task',
      'Permissions are hard limits and override the tools list.',
      '`read_only` agents never edit, write, install, or run mutating commands, even when they have `bash`.',
      'Tool availability or a granted skill never overrides role or permission boundaries.',
      "The task must match the agent's USE WHEN and none of its AVOID WHEN.",
      'sequence it (recon -> implement) or handle it directly. Never stretch a lane to cover it.',
      'If no specialist fits, execute directly rather than forcing a match.',
    ]) {
      expect(fitness).toContain(rule);
    }
  });

  it('requires a bounded delegation contract with scope, validation ownership, and inputs', () => {
    const prompt = buildMegamindPrompt([], 3);
    const contract = prompt.split('<delegation_contract>')[1]?.split('</delegation_contract>')[0] ?? '';
    for (const rule of [
      'Every delegated task must state:',
      'A bounded goal and done-criteria.',
      'Allowed scope: paths/areas it may touch (and write ownership if applicable).',
      'Validation owner: who runs which checks (the child, or you after reconciliation).',
      'Required inputs (including specialist-specific preconditions)',
      'referencing paths/lines (`src/app.ts:42`) rather than pasting full files.',
    ]) {
      expect(contract).toContain(rule);
    }
  });

  it('qualifies batching and reuse without making delegation the default', () => {
    const prompt = buildMegamindPrompt([], 3);
    expect(prompt).toContain('Neither is the default — the delegation gate in `<workflow>` decides.');
    expect(prompt).toContain('Once delegation is justified, batch all ready, independent delegated lanes in one call.');
    expect(prompt).toContain('This is a scheduling rule, not a reason to split or delegate additional work.');
    expect(prompt).toContain('For an already justified delegation, `continue` is cheaper');
    expect(prompt).toContain('Reuse: for an already justified delegation');
    for (const mandate of [
      'You are not the default implementation worker.',
      'For non-trivial coding work, identify separable lanes first and delegate',
      'Handle work directly only when',
      'Handle directly only for',
      'For multi-step implementation, broad discovery, external research, or complex debugging, delegate',
      'If two or more parts can proceed independently, dispatch them in parallel',
      'If lanes are independent, they belong in one call.',
      'multiple @fixer instances each scoped to its own folder',
      'Prefer reuse over creating new sessions every time.',
    ]) {
      expect(prompt).not.toContain(mandate);
    }
  });

  it('explains how to grant skills by name and extend them on continue', () => {
    const prompt = buildMegamindPrompt([definition('reviewer')], 3);
    const guide = prompt.slice(prompt.indexOf('<spawn_tool_guide>'));
    expect(guide).toContain('via `tasks[].skills` using names from `<available_skills>`');
    expect(guide).toContain('Grants persist across `continue`');
    expect(guide).toContain('a later `continue` can extend them');
    expect(prompt).not.toContain('pass the skill path');
  });

  it('states real concurrency and the default batch limit', () => {
    const prompt = buildMegamindPrompt([definition('fixer')], 3);
    expect(prompt).toContain('at most 3 spawned tasks run at once');
    expect(prompt).toContain(`at most ${MAX_SPAWN_TASKS} tasks per \`spawn\` call`);
    expect(buildMegamindPrompt([definition('fixer')], 3, 7)).toContain('at most 7 tasks per `spawn` call');
  });

  it('reflects changed concurrency while static text stays identical and output is deterministic', () => {
    const roster = [definition('fixer')];
    const a = buildMegamindPrompt(roster, 2);
    const b = buildMegamindPrompt(roster, 5);
    expect(buildMegamindPrompt(roster, 2)).toBe(a);
    expect(a).toContain('at most 2 spawned tasks');
    expect(b).toContain('at most 5 spawned tasks');
    expect(a.replace('at most 2 spawned tasks', 'X')).toBe(b.replace('at most 5 spawned tasks', 'X'));
  });

  it('normalizes invalid concurrency to 1', () => {
    for (const value of [0, -2, Number.NaN, 0.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(buildMegamindPrompt([definition('fixer')], value)).toContain('at most 1 spawned task runs at once');
    }
    expect(buildMegamindPrompt([definition('fixer')], 2.9)).toContain('at most 2 spawned tasks');
  });
});
