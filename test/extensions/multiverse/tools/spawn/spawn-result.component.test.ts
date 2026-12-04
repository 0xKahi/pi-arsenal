import { describe, expect, it } from 'bun:test';
import type { ExtensionToolContext, Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import type { ChildTelemetry, SpawnToolDetails } from '../../../../../src/extensions/multiverse/results/child-interaction.ts';
import { createSpawnTool, type SpawnToolHost } from '../../../../../src/extensions/multiverse/tools/spawn/spawn.tool.ts';
import { SpawnProgress } from '../../../../../src/extensions/multiverse/tools/spawn/spawn-progress.ts';
import {
  buildSpawnRows,
  formatContextUsage,
  MAX_VISIBLE_TASK_ROWS,
  SpawnResultComponent,
  type SpawnTaskRow,
  type SpawnTheme,
} from '../../../../../src/extensions/multiverse/tools/spawn/spawn-result.component.ts';
import { childInteraction } from '../../interaction-fixture.ts';

/** Identity theme: assertions read the rendered text, not escape sequences. */
const theme: SpawnTheme = { fg: (_color, text) => text, bold: text => text };

const render = (rows: SpawnTaskRow[], expanded = false, width = 120, sharedContext?: string): string => {
  const component = new SpawnResultComponent(theme, () => {});
  component.update({ rows, expanded, sharedContext });
  const output = component.render(width).join('\n');
  component.dispose();
  return output;
};

const args = {
  context: 'shared',
  tasks: [
    { action: 'create' as const, agent: 'fixer' as const, task: 'implement the fix' },
    { action: 'continue' as const, childSessionId: 'child-1', task: 'clarify the report' },
  ],
};

describe('formatContextUsage', () => {
  const { telemetry } = childInteraction();

  it.each([
    [49_500, 500_000, '9.9%/500k', 'dim'],
    [99_000, 1_000_000, '9.9%/1.0M', 'dim'],
    [29_900, 100_000, '29.9%/100k', 'dim'],
    [29_990, 100_000, '30.0%/100k', 'dim'],
    [30_000, 100_000, '30.0%/100k', 'warning'],
    [69_900, 100_000, '69.9%/100k', 'warning'],
    [69_990, 100_000, '70.0%/100k', 'warning'],
    [70_000, 100_000, '70.0%/100k', 'error'],
  ] as const)('formats %i tokens of %i as %s with %s tone', (contextTokens, contextWindow, text, tone) => {
    expect(formatContextUsage({ ...telemetry, contextTokens, contextWindow })).toEqual({ text, tone });
  });

  it.each<Partial<ChildTelemetry>>([
    { contextWindow: 500_000 },
    { contextTokens: null, contextWindow: 500_000 },
    { contextTokens: 49_500 },
    { contextTokens: 49_500, contextWindow: 0 },
    { contextTokens: 49_500, contextWindow: -1 },
  ])('omits usage when fields are missing or unusable: %j', fields => {
    expect(formatContextUsage({ ...telemetry, ...fields })).toBeUndefined();
  });

  it('omits usage without telemetry', () => {
    expect(formatContextUsage(undefined)).toBeUndefined();
  });
});

describe('buildSpawnRows', () => {
  it('renders the first frame from call arguments before any child event arrives', () => {
    const rows = buildSpawnRows({ args, details: undefined });
    const output = render(rows);

    expect(rows).toHaveLength(2);
    expect(output).toContain('fixer [1]');
    expect(output).toContain('new');
    expect(output).toContain('[2]');
    expect(output).toContain('resume');
    expect(output).toContain('queued');
  });

  it('keeps a queued task visually distinct from a started one and runs no timer for it', () => {
    const progress = new SpawnProgress(
      [
        { label: 'implement', agent: 'fixer', action: 'create' },
        { label: 'inspect', agent: 'explorer', action: 'create' },
      ],
      () => 1_000,
    );
    progress.start(0);

    const rows = buildSpawnRows({ args, details: details(progress), now: 3_500 });

    expect(rows[0]?.phase).toBe('waiting');
    expect(rows[0]?.elapsedMs).toBe(2_500);
    expect(rows[1]?.phase).toBe('queued');
    expect(rows[1]?.elapsedMs).toBeUndefined();
    const output = render(rows);
    expect(output).toContain('waiting');
    expect(output).toContain('queued');
    expect(output).toContain('2.5s');
    // A queued task holds no slot, so it shows no elapsed time.
    expect(output).toContain('—');
  });

  it('prefers live model, thinking level, display grants, and drops over the interaction', () => {
    const progress = new SpawnProgress([{ label: 'resume', agent: 'fixer', action: 'continue' }], () => 0);
    progress.start(0);
    progress.resolveModel(0, 'codex/gpt-6.2-sol', 'medium');
    progress.resolveSkills(0, ['live'], ['live-stale']);
    const previous = childInteraction();
    const rows = buildSpawnRows({
      args: undefined,
      details: {
        ...details(progress),
        interactions: [
          {
            ...previous,
            telemetry: { ...previous.telemetry, thinkingLevel: 'low' },
            grantedSkills: ['persisted'],
            droppedSkills: ['persisted-stale'],
          },
        ],
      },
    });

    expect(rows[0]).toMatchObject({
      model: 'codex/gpt-6.2-sol',
      thinkingLevel: 'medium',
      grantedSkills: ['live'],
      droppedSkills: ['live-stale'],
    });
    expect(render(rows, true)).toContain('dropped skills: [live-stale]');
  });

  it('restores persisted-only model and drops, and filters grants against the resolved agent definition', () => {
    const interaction = childInteraction({ grantedSkills: ['a', 'declared', 'b'], droppedSkills: ['stale'] });
    interaction.telemetry.thinkingLevel = 'low';
    const rows = buildSpawnRows({
      args: undefined,
      details: { version: 1, kind: 'spawn', interactions: [interaction] },
      definitionSkills: agent => (agent === 'fixer' ? ['declared'] : undefined),
    });

    expect(rows[0]).toMatchObject({
      model: 'anthropic/model',
      thinkingLevel: 'low',
      grantedSkills: ['a', 'b'],
      droppedSkills: ['stale'],
    });
    const collapsed = render(rows);
    expect(collapsed).toContain('anthropic/model (low)\n   + skills · [a, b]\n   0 tools');
    expect(collapsed).not.toContain('dropped skills');
    expect(render(rows, true)).toContain('dropped skills: [stale]');
  });

  it('advances the timer while a child sits inside one long tool call emitting no events', () => {
    const clock = { value: 0 };
    const progress = new SpawnProgress([{ label: 'implement', agent: 'fixer', action: 'create' }], () => clock.value);
    progress.start(0);
    progress.observe(0, { type: 'tool_execution_start', toolCallId: '1', toolName: 'bash', args: { command: 'sleep 90' } } as never);

    const early = render(buildSpawnRows({ args, details: details(progress), now: 1_000 }));
    const later = render(buildSpawnRows({ args, details: details(progress), now: 61_000 }));

    expect(early).toContain('1.0s');
    expect(later).toContain('1m01s');
    expect(later).toContain('bash sleep 90');
    expect(later).toContain('1 tool');
  });
});

describe('SpawnResultComponent', () => {
  it.each([
    ['success', 49_500, '9.9%/500k', 'dim', '↩ replied'],
    ['success', 150_000, '30.0%/500k', 'warning', '↩ replied'],
    ['failure', 350_000, '70.0%/500k', 'error', '✗ failed'],
  ] as const)('renders %s with %i context tokens as %s in %s', (status, contextTokens, segment, tone, activity) => {
    const { telemetry } = childInteraction();
    const interaction = childInteraction({ status, telemetry: { ...telemetry, contextTokens, contextWindow: 500_000 } });
    const rows = buildSpawnRows({ args: undefined, details: { version: 1, kind: 'spawn', interactions: [interaction] } });
    expect(renderLines(rows)[1]).toBe(`   0 tools · ${activity} · ${segment}`);

    // Simulate the tool count supplied by progress in a live result.
    const activeRows = rows.map(row => ({ ...row, toolUses: 22 }));
    expect(renderLines(activeRows)[1]).toBe(`   22 tools · ${activity} · ${segment}`);
    const themed: SpawnTheme = { ...theme, fg: (color, text) => `<${color}>${text}</${color}>` };
    const component = new SpawnResultComponent(themed, () => {});
    component.update({ rows: activeRows, expanded: false });
    const lines = component.render(240);
    component.dispose();

    expect(lines[0]).toContain('<dim>0.0s</dim>');
    expect(lines[1]).toEndWith(`<dim> · </dim><${tone}>${segment}</${tone}>`);
  });

  it.each(['queued', 'waiting', 'running'] as const)('omits context usage while %s even when telemetry is present', phase => {
    const { telemetry } = childInteraction();
    const interaction = childInteraction({ telemetry: { ...telemetry, contextTokens: 49_500, contextWindow: 500_000 } });
    const rows = buildSpawnRows({ args: undefined, details: { version: 1, kind: 'spawn', interactions: [interaction] } });
    expect(renderLines(rows.map(row => ({ ...row, phase })))[1]).not.toContain('9.9%/500k');
  });

  it('omits context usage for older persisted interactions', () => {
    const rows = buildSpawnRows({ args: undefined, details: { version: 1, kind: 'spawn', interactions: [childInteraction()] } });
    expect(renderLines(rows)[1]).toBe('   0 tools · ↩ replied');
  });

  it('renders the batch header and lifecycle without a footer until a child settles', () => {
    const progress = new SpawnProgress(
      [
        { label: 'fix', agent: 'fixer', action: 'create' },
        { label: 'inspect', agent: 'explorer', action: 'continue' },
      ],
      () => 0,
    );
    progress.start(0);
    progress.start(1);
    const component = new SpawnResultComponent(theme, () => {});
    const update = () => {
      component.update({ rows: buildSpawnRows({ args, details: details(progress), now: 1000 }), expanded: false, boundaryNonce: 'boundary-nonce' });
      return component.render(120).join('\n');
    };
    expect(update()).toBe(
      [
        'spawn boundary-nonce (2)',
        '├─ fixer [1] · new · 1.0s',
        '│  0 tools · ⠋ waiting',
        '└─ explorer [2] · resume · 1.0s',
        '   0 tools · ⠋ waiting',
      ].join('\n'),
    );
    progress.observe(1, { type: 'tool_execution_start', toolCallId: 'read', toolName: 'read', args: { path: '~/file' } } as never);
    expect(update()).toContain('⠋ read ~/file');
    progress.observe(1, { type: 'tool_execution_end', toolCallId: 'read', toolName: 'read', isError: false } as never);
    expect(update()).toContain('✓ read ~/file');
    expect(update()).not.toContain('replied');
    progress.settle(0, 'success');
    expect(update()).toContain('↩ replied');
    expect(update()).toEndWith(' 1 reply');
    progress.settle(1, 'failure', 'model failure');
    expect(update()).toEndWith(' 1 reply · 1 failed');
    component.dispose();
  });

  it('styles the resolved model and inserts the colored skills line before activity', () => {
    const progress = new SpawnProgress(
      [
        { label: 'fix', agent: 'fixer', action: 'create' },
        { label: 'inspect', agent: 'explorer', action: 'create' },
      ],
      () => 0,
    );
    progress.start(0);
    progress.resolveModel(0, 'codex/gpt-6.2-sol', 'medium');
    progress.resolveSkills(0, ['a', 'b']);
    const themed: SpawnTheme = { ...theme, fg: (color, text) => `<${color}>${text}</${color}>` };
    const component = new SpawnResultComponent(themed, () => {});
    component.update({ rows: buildSpawnRows({ args: undefined, details: details(progress), now: 1000 }), expanded: false });

    const lines = component.render(240);
    component.dispose();
    expect(lines).toHaveLength(5);
    expect(lines[0]).toEndWith('<muted> · codex/gpt-6.2-sol (medium)</muted>');
    expect(lines[1]).toBe('<dim>│  </dim><toolDiffAdded>+</toolDiffAdded><muted> skills</muted><dim> · </dim><muted>[a, b]</muted>');
    expect(lines[2]).toContain('<muted>0 tools</muted>');
    expect(lines[3]).toEndWith('<dim>—</dim>');
    expect(lines[4]).toContain('queued');
  });

  it('renders a persisted model without parentheses and omits definition-only grants', () => {
    const rows = buildSpawnRows({
      args: undefined,
      details: { version: 1, kind: 'spawn', interactions: [childInteraction({ grantedSkills: ['declared'] })] },
      definitionSkills: () => ['declared'],
    });

    const lines = renderLines(rows);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toEndWith(' · anthropic/model');
    expect(lines[1]).toContain('0 tools');
  });

  it('sanitizes granted and dropped names and truncates the skills line at narrow widths', () => {
    const rows = buildSpawnRows({
      args: undefined,
      details: {
        version: 1,
        kind: 'spawn',
        interactions: [
          childInteraction({
            grantedSkills: ['\u001b[31ma\tline\nb\u0007', '界'.repeat(40)],
            droppedSkills: ['\u001b[2Jstale\tname'],
          }),
        ],
      },
    });

    expect(renderLines(rows)[1]).toStartWith('   + skills · [a line b , ');
    expect(render(rows, true)).toContain('dropped skills: [stale name]');
    // The truncator can append its own ANSI reset even with the identity theme.
    const lines = renderLines(rows, false, 28).map(stripTrailingReset);
    expect(lines[1]).toStartWith('   + skills · [a line b , ');
    expect(lines[1]).not.toEndWith(']');
    for (const line of lines) {
      expect(line).not.toContain('\u001b');
      expect(line).not.toContain('\u0007');
      expect(line).not.toContain('\t');
      expect(line).not.toContain('\n');
      expect(visibleWidth(line)).toBeLessThanOrEqual(28);
    }
  });

  it('renders two lines per task plus a counts footer across mixed terminal states', () => {
    const clock = { value: 0 };
    const progress = new SpawnProgress(
      [
        { label: 'implement', agent: 'fixer', action: 'create' },
        { label: 'inspect', agent: 'explorer', action: 'continue' },
      ],
      () => clock.value,
    );
    progress.start(0);
    progress.start(1);
    progress.observe(0, { type: 'tool_execution_start', toolCallId: '1', toolName: 'edit', args: { file_path: 'src/a.ts' } } as never);
    progress.observe(0, { type: 'tool_execution_end', toolCallId: '1', toolName: 'edit', result: {}, isError: false } as never);
    progress.settle(0, 'success');
    progress.settle(1, 'failure', 'model error');

    const lines = renderLines(buildSpawnRows({ args, details: details(progress) }));

    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('fixer [1]');
    expect(lines[1]).toContain('↩ replied');
    expect(lines[3]).toContain('✗ failed');
    expect(lines[3]).not.toContain('model error');
    expect(lines[4]).toContain(' 1 reply · 1 failed');
  });

  it('shows the completed tool outcome from isError while a task is still running', () => {
    const progress = new SpawnProgress([{ label: 'implement', agent: 'fixer', action: 'create' }], () => 0);
    progress.start(0);
    progress.observe(0, { type: 'tool_execution_start', toolCallId: '1', toolName: 'bash', args: { command: 'bun test' } } as never);
    progress.observe(0, { type: 'tool_execution_end', toolCallId: '1', toolName: 'bash', result: {}, isError: true } as never);

    expect(render(buildSpawnRows({ args, details: details(progress) }))).toContain('✗ bash bun test');
  });

  it('expands to the activity trail, prompt, child session ID, checkpoints, telemetry, and response', () => {
    const progress = new SpawnProgress([{ label: 'implement', agent: 'fixer', action: 'create' }], () => 0);
    progress.start(0);
    progress.observe(0, { type: 'tool_execution_start', toolCallId: '1', toolName: 'bash', args: { command: 'git status' } } as never);
    progress.observe(0, { type: 'tool_execution_end', toolCallId: '1', toolName: 'bash', result: {}, isError: false } as never);
    progress.settle(0, 'success');
    const settled: SpawnToolDetails = {
      version: 1,
      kind: 'spawn',
      interactions: [childInteraction({ body: 'the child response', truncation: { totalBytes: 99, totalLines: 9 } })],
      progress: progress.snapshot(),
    };

    const output = render(buildSpawnRows({ args, details: settled }), true);

    expect(output).toContain('󰻞 prompt:\n│  implement the fix');
    expect(output).toContain(' tool logs:\n│  - ✓ bash git status');
    expect(output).toContain('✓ fixer [1]\n  ---\n  childSessionId: child-1');
    expect(output).toContain('checkpoints: none → leaf');
    expect(output).toContain('telemetry: anthropic/model');
    expect(output).toContain('truncated: cut from 9 lines / 99 bytes');
    expect(output).toContain('the child response');
    // Envelope boundary markup is model-facing only and never rendered to the user.
    expect(output).not.toContain('TASK_1_RESPONSE');
    expect(output).not.toContain('boundary');
  });

  it('sanitizes child-authored tool arguments and bounds every line to the width', () => {
    const progress = new SpawnProgress([{ label: 'implement', agent: 'fixer', action: 'create' }], () => 0);
    progress.start(0);
    progress.observe(0, {
      type: 'tool_execution_start',
      toolCallId: '1',
      toolName: 'grep',
      args: { pattern: '\u001b[2J\u001b[31mHIJACK\u0007' },
    } as never);
    const hostile = childInteraction({ body: `\u001b[2J${'w'.repeat(400)}` });
    const rows = buildSpawnRows({
      args,
      details: { version: 1, kind: 'spawn', interactions: [hostile], progress: progress.snapshot() },
      now: 1000,
    });

    for (const line of renderLines(rows, true, 40)) {
      expect(stripTrailingReset(line)).not.toContain('\u001b');
      expect(line).not.toContain('\u0007');
      expect(visibleWidth(line)).toBeLessThanOrEqual(40);
    }
  });

  it('caps visible rows with an overflow indicator', () => {
    const rows = Array.from({ length: MAX_VISIBLE_TASK_ROWS + 4 }, (_, index) => ({
      index,
      label: `task ${index}`,
      agent: 'fixer',
      action: 'create' as const,
      phase: 'queued' as const,
      toolUses: 0,
      toolRunning: false,
      trail: [],
    }));

    const lines = renderLines(rows);

    expect(lines).toHaveLength(MAX_VISIBLE_TASK_ROWS * 2 + 1);
    expect(lines.at(-1)).toContain('… 4 more tasks');
  });

  it('degrades to plain text instead of throwing when rendering fails', () => {
    const brokenTheme: SpawnTheme = {
      fg: (_color, text) => {
        if (text.includes('fixer')) throw new Error('theme exploded');
        return text;
      },
      bold: text => text,
    };
    const component = new SpawnResultComponent(brokenTheme, () => {});
    component.update({ rows: buildSpawnRows({ args, details: undefined }), expanded: false });

    expect(component.render(80).join('\n')).toContain('1. fixer · queued');
    component.dispose();
  });
});

describe('shared context', () => {
  const rows: SpawnTaskRow[] = [
    {
      index: 0,
      label: 'task 1',
      agent: 'fixer',
      action: 'create',
      phase: 'queued',
      toolUses: 0,
      toolRunning: false,
      trail: [],
      prompt: 'own task text',
    },
  ];

  it('appears after the header and before the first task row when expanded', () => {
    const component = new SpawnResultComponent(theme, () => {});
    component.update({ rows, expanded: true, boundaryNonce: 'a4f9c2', sharedContext: 'Repo details' });
    const lines = component.render(120);
    expect(lines.findIndex(line => line.includes('spawn a4f9c2'))).toBeLessThan(lines.findIndex(line => line.includes('shared context:')));
    expect(lines.findIndex(line => line.includes('shared context:'))).toBeLessThan(lines.findIndex(line => line.includes('fixer [1]')));
    component.dispose();
  });

  it('shows a short context in full without a more-lines suffix', () => {
    const output = renderLines(rows, true, 120, 'short context');
    expect(output.join('\n')).toContain('short context');
    expect(output.join('\n')).not.toContain('more lines');
  });

  it('caps many source lines and reports the omitted rendered-line count', () => {
    const output = renderLines(rows, true, 120, Array.from({ length: 14 }, (_, index) => `line ${index + 1}`).join('\n'));
    expect(output).toContain('│  … 4 more lines');
  });

  it('caps a single paragraph after wrapping at a narrow width', () => {
    const output = renderLines(rows, true, 40, 'word '.repeat(100));
    expect(output.some(line => line.includes('more lines'))).toBe(true);
    const labelIndex = output.findIndex(line => line.includes('shared context:'));
    const rowIndex = output.findIndex(line => line.includes('fixer [1]'));
    const contextLines = output.slice(labelIndex + 1, rowIndex).filter(line => line.startsWith('│  '));
    expect(contextLines).toHaveLength(12);
    expect(contextLines.at(-2)).toContain('more lines');
  });

  it('renders none for absent and empty context', () => {
    expect(renderLines(rows, true).join('\n')).toContain('shared context:\n│  none');
    expect(renderLines(rows, true, 120, '').join('\n')).toContain('shared context:\n│  none');
  });

  it('sanitizes context and bounds every rendered line', () => {
    const output = renderLines(rows, true, 40, `\u001b[31m${'x'.repeat(200)}\u0007`);
    for (const line of output) {
      expect(line).not.toContain('\u001b');
      expect(line).not.toContain('\u0007');
      expect(visibleWidth(line)).toBeLessThanOrEqual(40);
    }
  });

  // The label carries a double-width glyph, so a terminal narrower than the label must
  // truncate it like every other line rather than overflow the parent frame.
  it('bounds the label itself when the terminal is narrower than the label', () => {
    for (const line of renderLines(rows, true, 8, 'x'.repeat(200))) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(8);
    }
  });

  it('omits the block when collapsed and keeps each prompt task-specific', () => {
    expect(renderLines(rows, false, 120, 'shared secret').join('\n')).not.toContain('shared context:');
    const expanded = renderLines(rows, true, 120, 'shared secret').join('\n');
    expect(expanded).toContain('prompt:\n   own task text');
    expect(expanded).not.toContain('prompt:\n   shared secret');
  });
});

describe('spawn renderResult', () => {
  it('reuses the same component across renders so spinner and timer state survive', () => {
    const tool = createSpawnTool({
      getExecutionContext: () => ({}) as never,
      availableAgents: () => ['fixer'],
      availableSkills: () => [],
      definitionSkills: () => undefined,
    } satisfies SpawnToolHost);
    const context = { args, invalidate: () => {}, lastComponent: undefined as unknown };

    const first = tool.renderResult?.({ content: [] } as never, { expanded: false, isPartial: true }, theme as unknown as Theme, context as never);
    context.lastComponent = first;
    const second = tool.renderResult?.({ content: [] } as never, { expanded: false, isPartial: true }, theme as unknown as Theme, context as never);

    expect(first).toBeInstanceOf(SpawnResultComponent);
    expect(second).toBe(first as never);
    const expanded = tool.renderResult?.({ content: [] } as never, { expanded: true, isPartial: true }, theme as unknown as Theme, context as never);
    expect((expanded as SpawnResultComponent).render(120).join('\n')).toContain('shared context:\n│  shared');
    (first as SpawnResultComponent).dispose();
  });

  it('uses the host definition to filter grants when rendering persisted interactions', () => {
    const tool = createSpawnTool({
      getExecutionContext: () => undefined,
      availableAgents: () => ['fixer'],
      availableSkills: () => [],
      definitionSkills: name => (name === 'fixer' ? ['declared'] : undefined),
    });
    const result = {
      content: [],
      details: { version: 1, kind: 'spawn', interactions: [childInteraction({ grantedSkills: ['declared', 'granted'] })] },
    };
    const component = tool.renderResult?.(result as never, { expanded: false, isPartial: false }, theme as unknown as Theme, { args } as never);
    const output = (component as SpawnResultComponent).render(120).join('\n');

    expect(output).toContain('+ skills · [granted]');
    expect(output).not.toContain('declared');
    (component as SpawnResultComponent).dispose();
  });

  it('persists the capped progress trail with the settled result so it can be expanded later', async () => {
    const progress = new SpawnProgress([{ label: 'implement', agent: 'fixer', action: 'create' }], () => 0);
    progress.start(0);
    progress.observe(0, { type: 'tool_execution_start', toolCallId: '1', toolName: 'bash', args: { command: 'git diff' } } as never);
    progress.settle(0, 'success');
    const tool = createSpawnTool({
      getExecutionContext: () => ({}) as never,
      availableAgents: () => ['fixer'],
      availableSkills: () => [],
      definitionSkills: () => undefined,
      run: async () => ({ interactions: [childInteraction({ body: 'done' })], progress, aborted: false }),
    });

    const result = await tool.execute(
      'call-1',
      { context: 'shared', tasks: [{ action: 'create', agent: 'fixer', task: 'implement' }] } as never,
      undefined,
      undefined,
      { cwd: '/tmp' } as unknown as ExtensionToolContext,
    );

    expect(result.details.boundaryNonce).toMatch(/^[0-9a-f]+$/);
    expect(result.details.progress?.[0]?.trail).toEqual([{ tool: 'bash', input: 'git diff' }]);
  });
});

function stripTrailingReset(line: string): string {
  const reset = '\u001b[0m';
  return line.endsWith(reset) ? line.slice(0, -reset.length) : line;
}

function details(progress: SpawnProgress): SpawnToolDetails {
  return { version: 1, kind: 'spawn', interactions: [], progress: progress.snapshot() };
}

function renderLines(rows: SpawnTaskRow[], expanded = false, width = 120, sharedContext?: string): string[] {
  const component = new SpawnResultComponent(theme, () => {});
  component.update({ rows, expanded, sharedContext });
  const lines = component.render(width);
  component.dispose();
  return lines;
}
