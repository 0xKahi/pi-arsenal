import { Key, matchesKey } from '@earendil-works/pi-tui';
import { VimNavigationScheme } from '../../../libs/modal/navigation/vim-scheme';
import type { Hint, NavigationResult, NavigationScheme } from '../../../libs/modal/types';

/**
 * Form navigation: the shared Vim scheme used by the other pi-arsenal modals
 * (`j/k` + arrows step, `Ctrl+u/d` page, `gg/G` bounds, Enter confirm, Esc/`q`
 * dismiss) plus Ctrl+C as an additional cancel key.
 */
export class AskNavigationScheme implements NavigationScheme {
  private readonly inner = new VimNavigationScheme();

  public consume(data: string): NavigationResult {
    if (matchesKey(data, Key.ctrl('c'))) {
      this.inner.reset();
      return { handled: true, action: 'dismiss' };
    }
    return this.inner.consume(data);
  }

  public reset(): void {
    this.inner.reset();
  }

  public hints(stepLabel?: string): Hint[] {
    return this.inner.hints(stepLabel);
  }
}
