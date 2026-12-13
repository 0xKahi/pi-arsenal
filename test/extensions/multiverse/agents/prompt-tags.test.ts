import { describe, expect, it } from 'bun:test';
import { getDocsPath, getExamplesPath, getReadmePath } from '@earendil-works/pi-coding-agent';
import { renderSubagentPrompt, validatePromptTags } from '../../../../src/extensions/multiverse/agents/prompt-tags.ts';

const context = {
  selectedTools: ['read', 'bash', 'grep', 'secret', 'unknown'],
  hiddenTools: ['secret'],
  toolSnippets: { read: 'Read files', bash: 'Run commands', grep: 'Search', secret: 'Hidden' },
  toolGuidelines: { read: [' Read first ', 'Shared'], bash: ['Shared', 'Run safely'], secret: ['Never expose'] },
};

describe('subagent prompt tags', () => {
  it('returns prompts without tags verbatim', () => {
    const prompt = '\nhello\n\n<tools>custom</tools>  \n';
    expect(renderSubagentPrompt(prompt, {})).toBe(prompt);
    expect(validatePromptTags(prompt, 'agent.md')).toEqual([]);
  });

  it.each(['true', '"true"', "'true'"])('wraps tools with wrap=%s', wrap => {
    expect(renderSubagentPrompt(`<pi-arsenal insert="pi-tools" wrap=${wrap} />`, context)).toBe('<tools>\n- read: Read files\n- bash: Run commands\n- grep: Search\n</tools>');
  });

  it.each(['false', '"false"', "'false'"])('renders unwrapped tools with wrap=%s', wrap => {
    const tag = `<pi-arsenal insert='pi-tools' wrap=${wrap} />`;
    expect(validatePromptTags(tag, 'agent.md')).toEqual([]);
    expect(renderSubagentPrompt(tag, context)).toBe('- read: Read files\n- bash: Run commands\n- grep: Search');
  });

  it('defaults to wrapping and preserves surrounding non-empty formatting', () => {
    expect(renderSubagentPrompt('Before\n\n<pi-arsenal insert="pi-tools" />\n\nAfter', { selectedTools: ['read'], toolSnippets: { read: 'Read' } })).toBe('Before\n\n<tools>\n- read: Read\n</tools>\n\nAfter');
  });

  it('deduplicates trimmed active guidelines and excludes hidden guidelines', () => {
    expect(renderSubagentPrompt('<pi-arsenal insert="pi-tool-guidelines" />', context)).toBe('<rules>\n- Read first\n- Shared\n- Run safely\n</rules>');
    expect(renderSubagentPrompt('<pi-arsenal insert="pi-tool-guidelines" wrap=false />', context)).toBe('- Read first\n- Shared\n- Run safely');
  });

  it.each([
    [['bash'], 'Use bash for file operations like ls, rg, find'],
    [['powershell'], 'Use PowerShell for file operations like listing, searching, and finding files'],
    [['bash', 'powershell'], 'Use bash or PowerShell for file operations like listing, searching, and finding files'],
  ] as const)('matches native shell fallback for %j', (selectedTools, rule) => {
    expect(renderSubagentPrompt('<pi-arsenal insert="pi-tool-guidelines" wrap=false />', { selectedTools: [...selectedTools] })).toBe(`- ${rule}`);
  });

  it.each(['grep', 'find', 'ls'])('suppresses fallback with visible %s, but not hidden search tools', name => {
    const tag = '<pi-arsenal insert="pi-tool-guidelines" />';
    expect(renderSubagentPrompt(tag, { selectedTools: ['bash', name] })).toBe('');
    expect(renderSubagentPrompt(tag, { selectedTools: ['bash', name], hiddenTools: [name] })).toContain('Use bash for file operations like ls, rg, find');
    expect(renderSubagentPrompt(tag, { selectedTools: ['bash'], hiddenTools: ['bash'] })).toBe('');
  });

  it.each(['pi-tools', 'pi-tool-guidelines'])('omits empty %s blocks and their standalone lines', insert => {
    expect(renderSubagentPrompt(`Before\n  <pi-arsenal insert="${insert}" />\nAfter`, {})).toBe('Before\nAfter');
    expect(renderSubagentPrompt(`before <pi-arsenal insert="${insert}" /> after`, {})).toBe('before  after');
    expect(renderSubagentPrompt(`<pi-arsenal insert="${insert}" />`, { selectedTools: ['missing'] })).toBe('');
  });

  it.each([true, false])('renders native docs guidance (wrap=%s)', wrap => {
    const rendered = renderSubagentPrompt(`<pi-arsenal insert="pi-docs" wrap=${wrap} />`, {});
    expect(rendered.startsWith('<docs>')).toBe(wrap);
    expect(rendered.endsWith('</docs>')).toBe(wrap);
    expect(rendered).toContain(`- Main documentation: ${getReadmePath()}`);
    expect(rendered).toContain(`- Additional docs: ${getDocsPath()}`);
    expect(rendered).toContain(`- Examples: ${getExamplesPath()} (extensions, custom tools, SDK)`);
    expect(rendered).toContain('not the current working directory');
    expect(rendered).toContain('Before implementing harness changes, read the relevant docs and examples in full, following related cross-references.');
  });

  it.each([
    ['<pi-arsenal insert="pi-tools">', 'self-closing'],
    ['<pi-arsenal />', 'missing insert'],
    ['<pi-arsenal insert="unknown" />', 'unknown insert target'],
    ['<pi-arsenal insert="pi-tools" foo="bar" />', 'unknown attribute'],
    ['<pi-arsenal insert="pi-tools" insert="pi-docs" />', 'duplicate attribute'],
    ['<pi-arsenal insert="pi-tools" wrap=true wrap=false />', 'duplicate attribute'],
    ['<pi-arsenal insert="pi-tools" wrap=yes />', 'invalid wrap'],
    ['<pi-arsenal insert="pi-tools" broken />', 'malformed attribute'],
    ['<pi-arsenal insert="pi-tools" wrap="false />', 'malformed attribute'],
    ['<pi-arsenal insert=pi-tools />', 'insert must be quoted'],
    ['<pi-arsenal insert="pi-tools"wrap=false />', 'malformed attribute'],
  ])('warns and strips invalid markup %s', (raw, reason) => {
    const warnings = validatePromptTags(raw, '/agents/example.md');
    expect(warnings.some(warning => warning.reason.includes(reason))).toBe(true);
    expect(warnings.every(warning => warning.filePath === '/agents/example.md' && warning.raw === raw)).toBe(true);
    expect(renderSubagentPrompt(`before\n${raw}\nafter`, context)).toBe('before\nafter');
  });

  it('preserves dollar replacement patterns in snippets and guidelines', () => {
    const literal = "$'a' $& $$ $`";
    const rendering = { selectedTools: ['read'], toolSnippets: { read: literal }, toolGuidelines: { read: [literal] } };
    expect(renderSubagentPrompt('Before\n  <pi-arsenal insert="pi-tools" />\nAfter', rendering))
      .toBe(`Before\n  <tools>\n- read: ${literal}\n</tools>\nAfter`);
    expect(renderSubagentPrompt('Before\n<pi-arsenal insert="pi-tool-guidelines" />\nAfter', rendering))
      .toBe(`Before\n<rules>\n- ${literal}\n</rules>\nAfter`);
  });

  it.each(['"a>b"', "'a>b'"])('strips the entire invalid tag with quoted > in %s', value => {
    const raw = `<pi-arsenal insert=${value} />`;
    expect(validatePromptTags(raw, 'agent.md')).toEqual([{ filePath: 'agent.md', raw, reason: 'unknown insert target: a>b' }]);
    expect(renderSubagentPrompt(`before\n${raw}\nafter`, context)).toBe('before\nafter');
    expect(renderSubagentPrompt(`before ${raw} after`, context)).toBe('before  after');
  });

  it('emits one warning per invalid tag with all reasons joined', () => {
    const raw = '<pi-arsenal insert="unknown" wrap=yes foo="bar">';
    expect(validatePromptTags(raw, 'agent.md')).toEqual([{
      filePath: 'agent.md', raw,
      reason: 'tag must be self-closing; unknown attribute: foo; unknown insert target: unknown; invalid wrap value: yes',
    }]);
  });

  it('expands multiple tags independently', () => {
    expect(renderSubagentPrompt('<pi-arsenal insert="bad" /><pi-arsenal insert="pi-tools" wrap=false /><pi-arsenal insert="pi-tool-guidelines" wrap=false />', { selectedTools: ['read'], toolSnippets: { read: 'Read' }, toolGuidelines: { read: ['Read first'] } })).toBe('- read: Read- Read first');
  });
});
