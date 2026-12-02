import { describe, expect, it } from 'bun:test';
import type { SubagentDefinition } from '../../../../src/extensions/multiverse/agents/subagent-definition.ts';
import { buildMegamindPrompt } from '../../../../src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts';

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
});
