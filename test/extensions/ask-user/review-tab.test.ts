import { describe, expect, mock, test } from 'bun:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import type { NormalizedQuestion } from '../../../src/extensions/ask-user/types';
import type { AskFormHost, FormOutcome } from '../../../src/extensions/ask-user/ui/form-host';
import { ReviewTab } from '../../../src/extensions/ask-user/ui/review-tab';

const identityTheme = { fg: (_color: string, text: string) => text } as Theme;
const taggingTheme = {
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
  bold: (text: string) => text,
} as Theme;

const questions: NormalizedQuestion[] = [
  { id: 'db', label: 'Database', prompt: 'Which database?', type: 'single', options: [{ value: 'sqlite', label: 'SQLite', recommended: false }] },
  { id: 'logs', label: 'Logging', prompt: 'How should we log?', type: 'multi', options: [{ value: 'json', label: 'JSON', recommended: false }] },
  { id: 'deploy', label: 'Deploy', prompt: 'Where to deploy?', type: 'preview', options: [{ value: 'fly', label: 'Fly.io', recommended: false }] },
  { id: 'name', label: 'Name', prompt: 'What is the name?', type: 'text', options: [] },
];

function setup(questionCount = questions.length, theme = identityTheme) {
  let state = AskUserFormState.create({ questions: questions.slice(0, questionCount) });
  const finish = mock((_outcome: FormOutcome) => undefined);
  const requestRender = mock(() => undefined);
  const host: AskFormHost = {
    get state() {
      return state;
    },
    apply(next) {
      state = 'state' in next ? next.state : next;
    },
    moveTab: () => undefined,
    finish,
    requestRender,
  };
  return { host, tab: new ReviewTab(host, { theme }), finish, requestRender };
}

describe('ReviewTab', () => {
  test('summarizes answers, skips, deferrals, and notes including unselected option notes', () => {
    const { host, tab } = setup(questions.length, taggingTheme);
    host.apply(AskUserFormState.selectSingle(host.state, 'db', 'sqlite'));
    host.apply(AskUserFormState.saveNote(host.state, 'logs', 'No preference'));
    host.apply(AskUserFormState.saveOptionNote(host.state, 'logs', 'json', 'Can we parse it?'));
    host.apply(AskUserFormState.saveNote(host.state, 'deploy', 'Need pricing'));
    host.apply(AskUserFormState.toggleDefer(host.state, 'deploy'));
    host.apply(AskUserFormState.saveText(host.state, 'name', 'pi-ask\ninternal'));

    expect(tab.label).toBe('Review');
    expect(tab.render(100, undefined)).toEqual([
      '<success>✓ Database:</success> SQLite',
      '<warning>\uf517 Logging:</warning> skipped',
      '  <mdListBullet>note:</mdListBullet> No preference',
      '  <mdListBullet>JSON note:</mdListBullet> Can we parse it?',
      '<mdHeading>⏸ Deploy:</mdHeading> deferred',
      '  <mdListBullet>note:</mdListBullet> Need pricing',
      '<success>✓ Name:</success> pi-ask internal',
      '<accent>> 1 Submit</accent>',
      '  2 Elaborate',
      '  3 Cancel',
      '<dim>Elaborate: send notes back for clarification, then re-ask</dim>',
    ]);
    expect(tab.hints()).toEqual([
      ['Enter', 'Run action'],
      ['1-3', 'Highlight'],
    ]);
  });

  test('shows selected labels followed by selected custom answers', () => {
    const { host, tab } = setup();
    host.apply(AskUserFormState.toggleMulti(host.state, 'logs', 'json'));
    host.apply(AskUserFormState.saveCustom(host.state, 'logs', 'Logs to disk'));
    expect(tab.render(100, undefined)).toContain('✓ Logging: JSON, Logs to disk');
  });

  test('keeps actions visible when the height limits the summary', () => {
    const { tab } = setup();
    const rows = tab.render(100, 6);
    expect(rows).toHaveLength(6);
    expect(rows.slice(0, 5)).toEqual(['\uf517 Database: skipped', '… 3 more', '> 1 Submit', '  2 Elaborate', '  3 Cancel']);

    const compact = tab.render(100, 1);
    expect(compact).toHaveLength(1);
    expect(compact[0]).toContain('Submit');
    expect(compact[0]).toContain('Elaborate');
    expect(compact[0]).toContain('Cancel');
  });

  test.each([
    [['step-forward'], 'elaborate'],
    [['step-forward', 'step-forward'], 'cancel'],
    [['step-forward', 'step-back'], 'submit'],
  ] as const)('runs the highlighted action on confirm (%j)', (steps, outcome) => {
    const { tab, finish, requestRender } = setup();
    for (const step of steps) tab.handleNavigation(step);
    expect(requestRender).toHaveBeenCalledTimes(steps.length);
    expect(finish).not.toHaveBeenCalled();
    tab.handleNavigation('confirm');
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(outcome);
  });

  test('digits only highlight actions', () => {
    const { tab, finish } = setup();
    for (const [digit, label] of [
      ['3', 'Cancel'],
      ['2', 'Elaborate'],
      ['1', 'Submit'],
    ] as const) {
      tab.handleInput(digit);
      expect(tab.render(100, undefined)).toContain(`> ${digit} ${label}`);
    }
    tab.handleInput('23');
    tab.handleInput('4');
    expect(tab.render(100, undefined)).toContain('> 1 Submit');
    expect(finish).not.toHaveBeenCalled();
  });

  test('submits when one of two questions is unanswered', () => {
    const { host, tab, finish } = setup(2);
    host.apply(AskUserFormState.selectSingle(host.state, 'db', 'sqlite'));
    expect(tab.render(100, undefined)).toContain('\uf517 Logging: skipped');
    tab.handleNavigation('confirm');
    expect(finish).toHaveBeenCalledWith('submit');
  });
});
