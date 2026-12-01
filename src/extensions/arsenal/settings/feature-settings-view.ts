import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  BODY_INDENT,
  fitLine,
  type Hint,
  ListTab,
  type ModalLayer,
  type ModalTab,
  type NavigationAction,
  wrapDescriptionLines,
} from '../../../libs/modal';
import type { ArsenalConfigStore, ConfigLayer, FeatureConfigState } from '../config-store';
import type { ArsenalFeature } from '../features';
import { renderMenuErrors, renderMenuHint, renderMenuRow, renderMenuTitle } from '../menu-style';

export interface ReloadNotice {
  changed: boolean;
}

export function renderReloadFooter(theme: Theme, notice: ReloadNotice, width: number): string[] {
  return notice.changed ? [fitLine(`${BODY_INDENT}${theme.fg('warning', 'reload for changes to take effect')}`, width)] : [];
}

export interface FeatureSettingsViewOptions {
  feature: ArsenalFeature;
  store: ArsenalConfigStore;
  notice: ReloadNotice;
  requestRender: () => void;
  /** Let the host render the footer hints and reload warning. */
  embedded?: boolean;
  /** Layer-only hook, called after any pending write settles. */
  onDispose?: () => void;
}

type SettingsAction = { label: string; description: string; layer: ConfigLayer; enabled?: boolean };

const RESET_PROJECT: SettingsAction = { label: 'Reset project override', description: 'use the global value', layer: 'project' };
const ACTION_WIDTH = 'Disable in this project'.length + 2;

export class FeatureSettingsView implements ModalTab, ModalLayer {
  public readonly label = 'Settings';
  private list!: ListTab<SettingsAction>;
  private state!: FeatureConfigState;
  private errors: string[] = [];
  private actionError: string | undefined;
  private busy = false;
  private disposed = false;

  public constructor(
    private readonly theme: Theme,
    private readonly options: FeatureSettingsViewOptions,
  ) {
    this.refresh();
  }

  public get rendersHints(): boolean {
    return !this.options.embedded;
  }

  public onActivate(): void {
    this.refresh();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.busy) this.options.onDispose?.();
  }

  public render(width: number, height: number | undefined): string[] {
    const { feature, store, notice } = this.options;
    const detail = (text: string) => wrapDescriptionLines(this.theme, text, 'muted', width);
    const title = renderMenuTitle(this.theme, feature.label, width);
    const paths = [
      ...detail(`global: ${store.getConfigPath('global')}`),
      ...(this.state.project === undefined ? [] : detail(`project override: ${store.getConfigPath('project')}`)),
    ];
    const state = detail(`State: ${this.state.enabled ? 'enabled' : 'disabled'}`);
    const errors = renderMenuErrors(this.theme, new Set(this.actionError === undefined ? this.errors : [...this.errors, this.actionError]), width);
    const header = [title, ...paths, ...state, ...errors];
    const full = [...header, '', ...this.list.render(width, undefined)];
    if (height === undefined || full.length <= height) return full;
    if (height <= 0) return [];

    // In a bounded feature tab, drop spacer lines before clipping any content.
    if (height === 1) {
      return this.rendersHints && notice.changed ? renderReloadFooter(this.theme, notice, width) : this.list.render(width, 1).slice(0, 1);
    }
    const footer = this.renderFooter(width).slice(1);
    const headerHeight = Math.max(0, height - footer.length - 1);
    const visibleHeader = header.length <= headerHeight ? header : [title, ...errors, ...state, ...paths].slice(0, headerHeight);
    const listHeight = height - visibleHeader.length - footer.length;
    return [...visibleHeader, ...this.list.render(width, listHeight).slice(0, listHeight), ...footer];
  }

  public handleInput(data: string): void {
    this.list.handleInput(data);
  }

  public handleNavigation(action: NavigationAction): void {
    this.list.handleNavigation(action);
  }

  public hints(): Hint[] {
    return this.options.embedded ? [['Enter', 'Select']] : [];
  }

  private refresh(): void {
    const { feature, store } = this.options;
    const { features, errors } = store.read();
    this.state = features[feature.id];
    this.errors = errors;
    const enabled = !this.state.enabled;
    const toggle = enabled ? 'Enable' : 'Disable';
    const action = (label: string, layer: ConfigLayer): SettingsAction => ({
      label,
      layer,
      enabled,
      description: `saved to the ${layer} config.json`,
    });
    const items = this.state.project === undefined ? [action(toggle, 'global')] : [action(toggle, 'project'), RESET_PROJECT];
    if (this.state.project === undefined && store.isProjectTrusted()) items.push(action(`${toggle} in this project`, 'project'));
    this.list = new ListTab(this.theme, {
      label: this.label,
      items,
      renderRow: ({ label, description }, active) => renderMenuRow(this.theme, label, description, active, ACTION_WIDTH),
      onConfirm: selection => void this.confirm(selection),
      footer: ({ width }) => this.renderFooter(width),
    });
  }

  private renderFooter(width: number): string[] {
    if (this.options.embedded) return [];
    return ['', ...renderReloadFooter(this.theme, this.options.notice, width), renderMenuHint(this.theme, 'select', 'back', width)];
  }

  private async confirm(action: SettingsAction): Promise<void> {
    if (this.busy || this.disposed) return;
    const { feature, store, notice, onDispose, requestRender } = this.options;
    this.busy = true;
    this.actionError = undefined;
    try {
      if (action.enabled === undefined) await store.resetProjectOverride(feature.id);
      else await store.setEnabled(feature.id, action.layer, action.enabled);
      notice.changed = true;
      if (!this.disposed) this.refresh();
    } catch (error) {
      this.actionError = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      if (this.disposed) onDispose?.();
      requestRender();
    }
  }
}
