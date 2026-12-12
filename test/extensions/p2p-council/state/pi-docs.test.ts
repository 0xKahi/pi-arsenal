import { describe, expect, test } from 'bun:test';
import { getDocsPath, getExamplesPath, getReadmePath } from '@earendil-works/pi-coding-agent';
import { renderPiDocs } from '../../../../src/extensions/p2p-council/state/pi-docs.ts';

// Test-only access: Pi 1.10 does not publicly export its default section builder.
const stockModule = new URL('./core/system-prompt.js', import.meta.resolve('@earendil-works/pi-coding-agent'));
const { buildSystemPromptSections } = await import(stockModule.href);

describe('renderPiDocs', () => {
  test('matches the installed stock docs section byte-for-byte', () => {
    const sections = buildSystemPromptSections({ cwd: '/unused-workspace' });
    expect(`<docs>\n${renderPiDocs()}\n</docs>`).toBe(sections.docs);
    for (const path of [getReadmePath(), getDocsPath(), getExamplesPath()]) {
      expect(renderPiDocs()).toContain(path);
    }
  });

  test('excludes other prompt sections, workspace instructions and conversation content', () => {
    const sections = buildSystemPromptSections({
      cwd: '/private-workspace-marker',
      appendSystemPrompt: 'private-conversation-marker',
      contextFiles: [{ path: '/private/AGENTS.md', content: 'private-project-marker' }],
      sections: { custom: 'private-custom-marker' },
      model: { id: 'private-model-marker', name: 'private-model-marker', provider: 'private-provider-marker' },
    });
    expect(`<docs>\n${renderPiDocs()}\n</docs>`).toBe(sections.docs);
    for (const marker of ['private-', 'AGENTS.md', 'You are a coding assistant', 'Be concise', '<project_instructions']) {
      expect(renderPiDocs()).not.toContain(marker);
    }
    expect(sections.project_context).toContain('private-project-marker');
    expect(sections.addendum).toContain('private-conversation-marker');
  });
});
