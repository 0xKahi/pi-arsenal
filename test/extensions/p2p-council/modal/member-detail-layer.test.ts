import { describe, expect, test } from 'bun:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { MemberDetailLayer } from '../../../../src/extensions/p2p-council/modal/member-detail-layer.ts';
import { createFakeVimTui, miniVimTestTheme } from '../../../libs/mini-vim-test-support.ts';

const theme = { ...miniVimTestTheme, fg: (color: string, value: string) => `[${color}]${value}` } as Theme;

describe('MemberDetailLayer', () => {
  test.each(['claude', 'codex'] as const)('shows full role and %s member metadata', harness => {
    const { tui } = createFakeVimTui();
    const layer = new MemberDetailLayer(theme, tui, {
      identity: {
        name: 'agent-a',
        role: 'Coordinates implementation work\nReviews regressions independently',
        lineage: ['agent1', 'agent2'],
        harness,
        variant: 'review',
        model: 'opus',
        cwd: '/tmp/worktree',
      },
      connectionType: 'host',
    });
    const rendered = layer.render(80, undefined).join('\n');
    for (const text of [
      '[mdHeading]agent-a',
      '[muted]  Role:',
      '[text]  Coordinates implementation work',
      '[text]  Reviews regressions independently',
      'Added by: agent1 → agent2',
      `[syntaxKeyword]  Harness: ${harness}`,
      'Variant: review',
      '[syntaxString]  Model: opus',
      '[warning]  Type: host',
      '[mdLinkUrl]  Cwd: /tmp/worktree',
    ]) {
      expect(rendered).toContain(text);
    }
  });

  test('shows manual, pi and default for missing metadata and treats whitespace-only roles as absent', () => {
    const { tui } = createFakeVimTui();
    const layer = new MemberDetailLayer(theme, tui, { identity: { name: 'agent-b', role: ' \n ', lineage: [] }, connectionType: 'client' });
    const rendered = layer.render(80, undefined).join('\n');
    expect(rendered).toContain('[dim]  no role defined');
    expect(rendered).toContain('Added by: manual');
    expect(rendered).toContain('Harness: pi');
    expect(rendered).toContain('Variant: default');
    expect(rendered).toContain('[muted]  Type: client');
  });

  test('fits content and recomputes the viewport after resizing down to one row', () => {
    const { tui } = createFakeVimTui({ rows: 60 });
    const layer = new MemberDetailLayer(miniVimTestTheme, tui, { identity: { name: 'a', role: 'word '.repeat(20) }, connectionType: 'client' });
    const full = layer.render(120, undefined);
    expect(full.at(-1)).toContain('Cwd:');
    expect(layer.render(20, undefined).length).toBeGreaterThan(full.length);
    expect(layer.render(20, 0)).toEqual([]);
    expect(layer.render(20, 1)).toHaveLength(1);
    layer.handleNavigation('last');
    expect(layer.render(20, 1)[0]).toContain('Cwd:');
    expect(layer.render(120, undefined)).toEqual(full);
  });

  test('wraps and scrolls long roles without dropping text in the auto-height dialog', () => {
    const { tui } = createFakeVimTui({ rows: 14 });
    const role = 'Starts with a statement that wraps across lines.\n\nEnds with a final sentence after the break.';
    const layer = new MemberDetailLayer(miniVimTestTheme, tui, { identity: { name: 'agent-b', role }, connectionType: 'client' });
    const initial = layer.render(24, undefined);
    expect(initial).toHaveLength(6);
    expect(initial.every(line => visibleWidth(line) <= 24)).toBe(true);
    expect(initial.join('\n')).toContain('Starts with a');
    expect(initial.join('\n')).not.toContain('Ends with');
    layer.handleNavigation('page-forward');
    expect(layer.render(24, undefined).join('\n')).toContain('across lines.');
    layer.handleNavigation('page-forward');
    expect(layer.render(24, undefined).join('\n')).toContain('Ends with a final');
    layer.handleNavigation('last');
    expect(layer.render(24, undefined).join('\n')).toContain('Cwd: —');
    layer.handleNavigation('first');
    expect(layer.render(24, undefined)).toEqual(initial);
  });
});
