export type HarnessIconKind = 'pi' | 'claude' | 'gemini' | 'codex';

/** Literal dynamic imports keep each asset a separate lazily loaded module in the published source tree. */
export function importHarnessIcon(harness: HarnessIconKind): Promise<{ default: string }> {
  switch (harness) {
    case 'pi':
      return import('./icons/pi-icon');
    case 'claude':
      return import('./icons/claude-icon');
    case 'gemini':
      return import('./icons/gemini-icon');
    case 'codex':
      return import('./icons/codex-icon');
  }
}
