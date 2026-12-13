import { copyToClipboard, type Theme } from '@earendil-works/pi-coding-agent';
import { wrapTextWithAnsi } from '@earendil-works/pi-tui';
import {
  type CopyCallback,
  type Hint,
  ListTab,
  type ModalTab,
  type ModalTabContext,
  type NavigationAction,
  SearchablePreview,
} from '../../../libs/modal';
import { formatRelativeAge, type PromptCache } from '../debug/prompt-cache';
import { formatError, sanitizeSingleLine, sanitizeTerminalText } from '../ui/index.ts';

export interface SystemPromptTabOptions {
  /** Ordered agent names: 'Megamind' followed by enabled subagents. */
  agents: string[];
  cache: PromptCache;
  resolvePrompt: (agent: string) => Promise<string>;
  copy?: CopyCallback;
  requestRender?: () => void;
  now?: () => number;
}

export class SystemPromptTab implements ModalTab {
  public readonly label = 'System Prompt';
  private readonly list: ListTab<string>;
  private context?: ModalTabContext;

  public constructor(
    private readonly theme: Theme,
    private readonly options: SystemPromptTabOptions,
  ) {
    this.list = new ListTab(theme, {
      label: this.label,
      items: options.agents,
      filterText: agent => agent,
      renderRow: (agent, selected) => `${selected ? theme.fg('accent', '→ ') : '  '}${sanitizeSingleLine(agent)}`,
      onConfirm: agent => this.openPrompt(agent),
      hints: () => this.hints(),
    });
  }

  public attach(context: ModalTabContext): void {
    this.context = context;
  }

  public applyFilter(query: string): void {
    this.list.applyFilter(query);
  }

  public handleInput(data: string): void {
    this.list.handleInput(data);
  }

  public handleNavigation(action: NavigationAction): void {
    this.list.handleNavigation(action);
  }

  public render(width: number, height: number | undefined): string[] {
    return this.list.render(width, height);
  }

  public hints(): Hint[] {
    return this.options.agents.length ? [['Enter', 'Preview']] : [];
  }

  private openPrompt(agent: string): void {
    if (!this.context) return;
    const now = this.options.now ?? Date.now;
    let currentEntry = this.options.cache.read(agent);
    let currentPrompt = currentEntry?.prompt ?? '';
    let statusText = 'Loading...';
    let disposed = false;
    const meta = () => (currentEntry ? `updatedAt: ${formatRelativeAge(currentEntry.updatedAt, now())}` : statusText);
    const preview = new SearchablePreview(this.theme, {
      title: `System Prompt · ${sanitizeSingleLine(agent)}`,
      meta,
      body: width =>
        sanitizeTerminalText(currentPrompt || (currentEntry ? '' : statusText))
          .split('\n')
          .flatMap(line => {
            const wrapped = wrapTextWithAnsi(line, Math.max(1, width));
            return wrapped.length ? wrapped : [''];
          }),
      copyText: () => currentPrompt,
      copy: this.options.copy ?? copyToClipboard,
      requestRender: this.options.requestRender,
      onRefresh: async () => {
        try {
          const fresh = await this.options.resolvePrompt(agent);
          if (disposed) return;
          const entry = this.options.cache.write(agent, fresh, now());
          currentPrompt = entry.prompt;
          currentEntry = entry;
          return undefined;
        } catch (error) {
          if (disposed) return;
          statusText = `Unable to load system prompt: ${sanitizeSingleLine(formatError(error))}`;
          return { meta: statusText };
        }
      },
    });
    const dispose = preview.dispose.bind(preview);
    preview.dispose = () => {
      disposed = true;
      dispose();
    };
    this.context.pushLayer(preview);
    // Use the preview's refresh lifecycle for loading, retry, and render requests.
    if (!currentEntry && !disposed) preview.refresh();
  }
}
