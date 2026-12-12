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
  it('assembles approved sections around arbitrary roster names and their metadata', () => {
    const prompt = buildMegamindPrompt([definition('researcher'), definition('reviewer')], 3);
    expect(prompt).toStartWith('\nYou are a workflow manager for coding work.');
    expect(prompt).toContain('<name>researcher</name>');
    expect(prompt).toContain('     - Lane: researcher lane');
    expect(prompt.indexOf('<name>researcher</name>')).toBeLessThan(prompt.indexOf('<name>reviewer</name>'));
    expect(prompt.indexOf('</available_agents>')).toBeLessThan(prompt.indexOf('<workflow>'));
    expect(prompt).toContain('<spawn_tool_guide>');
    expect(prompt).not.toContain('child-only prompt');
    expect(prompt).toContain('<tools>read</tools>');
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
