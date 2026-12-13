import { getDocsPath, getExamplesPath, getReadmePath, type NormalizedBuildSystemPromptOptions } from '@earendil-works/pi-coding-agent';

export type PromptTagRenderContext = Partial<
  Pick<NormalizedBuildSystemPromptOptions, 'selectedTools' | 'hiddenTools' | 'toolSnippets' | 'toolGuidelines'>
>;
export interface PromptTagWarning {
  filePath: string;
  raw: string;
  reason: string;
}

// Prefer complete quoted attributes; fall back for malformed, unterminated quotes.
const tagPattern = () => /<pi-arsenal\b(?:[^>"']|"[^"]*"|'[^']*')*>|<pi-arsenal\b[^>]*>/g;
const targets = ['pi-tools', 'pi-tool-guidelines', 'pi-docs'];

function parseTag(raw: string): { insert?: string; wrap: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!/\/\s*>$/.test(raw)) reasons.push('tag must be self-closing');
  let rest = raw.replace(/^<pi-arsenal\b/, '').replace(/\/?\s*>$/, '');
  const attributes = new Map<string, string>();
  while (rest.trim()) {
    const match = rest.match(/^\s+([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s'"=<>`]+))(?=\s|$)/);
    if (!match) {
      reasons.push('malformed attribute syntax');
      break;
    }
    const name = match[1] ?? '';
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (attributes.has(name)) reasons.push(`duplicate attribute: ${name}`);
    if (name !== 'insert' && name !== 'wrap') reasons.push(`unknown attribute: ${name}`);
    if (name === 'insert' && match[2] === undefined && match[3] === undefined) reasons.push('insert must be quoted');
    attributes.set(name, value);
    rest = rest.slice(match[0].length);
  }
  const insert = attributes.get('insert');
  if (insert === undefined) reasons.push('missing insert attribute');
  else if (!targets.includes(insert)) reasons.push(`unknown insert target: ${insert}`);
  const wrap = attributes.get('wrap');
  if (wrap !== undefined && wrap !== 'true' && wrap !== 'false') reasons.push(`invalid wrap value: ${wrap}`);
  return { insert, wrap: wrap !== 'false', reasons };
}

export function validatePromptTags(prompt: string, filePath: string): PromptTagWarning[] {
  return [...prompt.matchAll(tagPattern())].flatMap(([raw]) => {
    const reasons = parseTag(raw).reasons;
    return reasons.length ? [{ filePath, raw, reason: reasons.join('; ') }] : [];
  });
}

function docs(): string {
  return `Pi documentation (read only when the user asks about the harness itself, its SDK, extensions, themes, skills, or TUI):
- Main documentation: ${getReadmePath()}
- Additional docs: ${getDocsPath()}
- Examples: ${getExamplesPath()} (extensions, custom tools, SDK)
- When reading pi docs or examples, resolve docs/... under Additional docs and examples/... under Examples, not the current working directory
- When asked about: extensions (docs/extensions.md, examples/extensions/), themes (docs/themes.md), skills (docs/skills.md), prompt templates (docs/prompt-templates.md), TUI components (docs/tui.md), keybindings (docs/keybindings.md), SDK integrations (docs/sdk.md), custom providers (docs/custom-provider.md), adding models (docs/models.md), packages (docs/packages.md), environment variables (docs/environment-variables.md), MCP servers (docs/mcp.md), codemode scripts and non-LLM models such as classifiers and image models (docs/codemode.md)
- Before implementing harness changes, read the relevant docs and examples in full, following related cross-references.`;
}

export function renderSubagentPrompt(prompt: string, context: PromptTagRenderContext): string {
  const active = (context.selectedTools ?? []).filter(name => !(context.hiddenTools ?? []).includes(name));
  const expand = (raw: string): string => {
    const tag = parseTag(raw);
    if (tag.reasons.length) return '';
    let body: string;
    let wrapper: string;
    if (tag.insert === 'pi-tools') {
      wrapper = 'tools';
      body = active
        .filter(name => context.toolSnippets?.[name])
        .map(name => `- ${name}: ${context.toolSnippets?.[name] ?? ''}`)
        .join('\n');
    } else if (tag.insert === 'pi-tool-guidelines') {
      wrapper = 'rules';
      const rules: string[] = [];
      const bash = active.includes('bash');
      const powershell = active.includes('powershell');
      if ((bash || powershell) && !['grep', 'find', 'ls'].some(name => active.includes(name))) {
        rules.push(
          bash && powershell
            ? 'Use bash or PowerShell for file operations like listing, searching, and finding files'
            : powershell
              ? 'Use PowerShell for file operations like listing, searching, and finding files'
              : 'Use bash for file operations like ls, rg, find',
        );
      }
      for (const name of active) rules.push(...(context.toolGuidelines?.[name] ?? []));
      body = [...new Set(rules.map(rule => rule.trim()).filter(Boolean))].map(rule => `- ${rule}`).join('\n');
    } else {
      wrapper = 'docs';
      body = docs();
    }
    return body && tag.wrap ? `<${wrapper}>\n${body}\n</${wrapper}>` : body;
  };
  // Consume a standalone empty tag's line, without changing unrelated prompt whitespace.
  const tag = tagPattern().source;
  const pattern = new RegExp(`^[\\t ]*(${tag})[\\t ]*(?:\\r?\\n|$)|${tag}`, 'gm');
  return prompt.replace(pattern, (match, standalone: string | undefined) => {
    const rendered = expand(standalone ?? match);
    return standalone && rendered ? match.replace(standalone, () => rendered) : rendered;
  });
}
