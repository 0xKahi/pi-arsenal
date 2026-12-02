import { describe, expect, it } from 'bun:test';
import { Value } from 'typebox/value';
import {
  buildChildPrompt,
  describeTask,
  MAX_SPAWN_TASKS,
  spawnParameters,
  validateSpawnInput,
} from '../../../../../src/extensions/multiverse/tools/spawn/spawn.schema.ts';

const options = { availableAgents: ['fixer'] };

describe('spawn input validation', () => {
  it('accepts ordered create and continue variants', () => {
    const parsed = validateSpawnInput(
      {
        context: 'shared context',
        tasks: [
          { action: 'create', agent: 'fixer', task: 'implement' },
          { action: 'continue', childSessionId: 'child-1', task: 'follow up' },
        ],
      },
      options,
    );

    expect(parsed.tasks.map(task => task.action)).toEqual(['create', 'continue']);
    expect(parsed.tasks[1]).toMatchObject({ action: 'continue', childSessionId: 'child-1' });
    expect(spawnParameters.type).toBe('object');
  });

  it('accepts grants on create and continue and dedupes each in first-occurrence order', () => {
    const input = {
      context: 'shared',
      tasks: [
        { action: 'create', agent: 'fixer', task: 'implement', skills: ['review', 'design', 'review'] },
        { action: 'continue', childSessionId: 'child-1', task: 'follow up', skills: ['design', 'review', 'design'] },
      ],
    };
    const parsed = validateSpawnInput(input, { ...options, availableSkills: ['design', 'review'] });

    expect(Value.Check(spawnParameters, input)).toBe(true);
    expect(parsed.tasks.map(task => task.skills)).toEqual([['review', 'design'], ['design', 'review']]);
  });

  it.each([
    [['missing'], 'unknown skill "missing"'],
    [[12], 'invalid skill name 12'],
    [[''], 'invalid skill name ""'],
    [['  '], 'invalid skill name "  "'],
    ['review', 'skills must be an array'],
  ])('rejects invalid grants %j and identifies the task', (skills, error) => {
    const input = {
      context: 'shared',
      tasks: [
        { action: 'create', agent: 'fixer', task: 'implement' },
        { action: 'continue', childSessionId: 'child-1', task: 'follow up', skills },
      ],
    };

    expect(() => validateSpawnInput(input, { ...options, availableSkills: ['review'] })).toThrow(`continue child-1: ${error}`);
  });

  it('treats an omitted availableSkills option as an empty skill pool', () => {
    const input = { context: 'shared', tasks: [{ action: 'create', agent: 'fixer', task: 'implement', skills: ['review'] }] };

    expect(() => validateSpawnInput(input, options)).toThrow('fixer task 1: unknown skill "review"');
  });

  it('accepts any registered string name instead of a bundled enum', () => {
    const input = { context: 'shared', tasks: [{ action: 'create' as const, agent: 'researcher', task: 'investigate' }] };
    expect(validateSpawnInput(input, { availableAgents: ['researcher'] })).toEqual(input);
    expect(() => validateSpawnInput(input, { availableAgents: [] })).toThrow('unavailable agent');
    expect(JSON.stringify(spawnParameters)).not.toContain('explorer');
    expect(JSON.stringify(spawnParameters)).not.toContain('visualizer');
  });

  it('bounds the batch size in both the published schema and preflight validation', () => {
    const tasks = Array.from({ length: MAX_SPAWN_TASKS + 1 }, () => ({ action: 'create', agent: 'fixer', task: 'x' }));

    expect((spawnParameters.properties.tasks as { maxItems?: number }).maxItems).toBe(MAX_SPAWN_TASKS);
    expect(() => validateSpawnInput({ context: 'shared', tasks }, options)).toThrow(`at most ${MAX_SPAWN_TASKS}`);
    expect(() => validateSpawnInput({ context: 'shared', tasks: tasks.slice(0, MAX_SPAWN_TASKS) }, options)).not.toThrow();
  });

  it.each([
    ['empty array', { context: 'x', tasks: [] }],
    ['ambiguous variant', { context: 'x', tasks: [{ action: 'create', agent: 'fixer', childSessionId: 'x', task: 'x' }] }],
    ['unknown agent', { context: 'x', tasks: [{ action: 'create', agent: 'unknown', task: 'x' }] }],
    [
      'duplicate continue',
      {
        context: 'x',
        tasks: [
          { action: 'continue', childSessionId: 'same', task: 'x' },
          { action: 'continue', childSessionId: 'same', task: 'x' },
        ],
      },
    ],
    ['unknown field', { context: 'x', tasks: [{ action: 'create', agent: 'fixer', task: 'x', extra: true }] }],
  ])('rejects %s before dispatch', (_label, input) => {
    expect(() => validateSpawnInput(input, options)).toThrow('rejected before dispatch');
  });
});

describe('buildChildPrompt', () => {
  it('passes shared context and task-specific text to an interaction', () => {
    const prompt = buildChildPrompt(' shared context ', { action: 'create', agent: 'fixer', task: 'implement narrowly' });

    expect(prompt).toBe('shared context\n\nimplement narrowly');
  });

  it('labels tasks by agent or continuation target', () => {
    expect(describeTask({ action: 'create', agent: 'fixer', task: 'x' }, 0)).toBe('fixer task 1');
    expect(describeTask({ action: 'continue', childSessionId: 'child-1', task: 'x' }, 1)).toBe('continue child-1');
  });
});
