import { getCapabilities } from '@earendil-works/pi-tui';
import { ICON_COLUMNS, KittyImageSlot } from '../../../libs/terminal-image';
import { type HarnessIconKind, importHarnessIcon } from './harness-icon-assets.ts';

export { ICON_COLUMNS };

type IconLoader = (harness: HarnessIconKind) => Promise<{ default: string }>;

/** Icons placed (slot key -> position and harness) and still-missing icons wanted by one layout pass. */
export interface IconPass {
  placed: Map<string, { harness: HarnessIconKind; row: number; column?: number }>;
  wanted: Set<HarnessIconKind>;
}

export function newIconPass(): IconPass {
  return { placed: new Map(), wanted: new Set() };
}

export function asIconKind(harness: string): HarnessIconKind | undefined {
  return harness === 'pi' || harness === 'claude' || harness === 'gemini' || harness === 'codex' ? harness : undefined;
}

/**
 * Per-widget Kitty icon state. Loaded assets and in-flight loads are shared by harness;
 * slots (stable image IDs) and load failures belong to one widget instance.
 */
export class HarnessIcons {
  /** Loader used by widgets that do not inject one (tests replace and restore it). */
  static defaultLoader: IconLoader = importHarnessIcon;

  private static readonly loaded = new Map<HarnessIconKind, string>();
  private static readonly inflight = new Map<HarnessIconKind, Promise<string>>();

  /** Clears shared load state (tests). */
  static reset(): void {
    HarnessIcons.loaded.clear();
    HarnessIcons.inflight.clear();
  }

  private readonly slots = new Map<string, { slot: KittyImageSlot; harness: HarnessIconKind; row?: number; column?: number }>();
  /** Slots reassigned to another harness; their one-shot deletion is emitted by the next reconcile. */
  private readonly retired: KittyImageSlot[] = [];
  private readonly failed = new Set<HarnessIconKind>();
  private readonly requested = new Set<HarnessIconKind>();
  private disposed = false;
  /** While true (an overlay is open) rows keep their icon slot blank and no image is emitted. */
  suspended = false;

  constructor(private readonly loader: IconLoader = HarnessIcons.defaultLoader) {}

  supported(): boolean {
    return getCapabilities().images === 'kitty';
  }

  /** True when graphics are supported and the harness asset is loaded. */
  ready(harness: string): boolean {
    const kind = asIconKind(harness);
    return !this.disposed && kind !== undefined && this.supported() && HarnessIcons.loaded.has(kind);
  }

  /** Starts loads for visible, unloaded harnesses; `onLoaded` fires once per successful, still-live load. */
  request(harnesses: Iterable<HarnessIconKind>, onLoaded: (harness: HarnessIconKind) => void): void {
    if (this.disposed || !this.supported()) return;
    for (const harness of harnesses) {
      if (this.failed.has(harness) || this.requested.has(harness) || HarnessIcons.loaded.has(harness)) continue;
      this.requested.add(harness);
      let load = HarnessIcons.inflight.get(harness);
      if (!load) {
        load = this.loader(harness).then(module => module.default);
        HarnessIcons.inflight.set(harness, load);
        const clear = () => {
          if (HarnessIcons.inflight.get(harness) === load) HarnessIcons.inflight.delete(harness);
        };
        load.then(asset => {
          HarnessIcons.loaded.set(harness, asset);
          clear();
        }, clear);
      }
      load.then(
        () => {
          this.requested.delete(harness);
          if (!this.disposed) onLoaded(harness);
        },
        () => {
          this.requested.delete(harness);
          this.failed.add(harness);
        },
      );
    }
  }

  /** Placement escape (image plus two-column cursor advance) for a member's slot. */
  place(name: string, harness: HarnessIconKind): string {
    const asset = HarnessIcons.loaded.get(harness);
    if (asset === undefined) return '';
    let entry = this.slots.get(name);
    if (entry && entry.harness !== harness) {
      // Same name, different harness: a reassigned slot gets a fresh ID and the old image is deleted once.
      this.retired.push(entry.slot);
      entry = undefined;
    }
    if (!entry) {
      entry = { slot: new KittyImageSlot(), harness };
      this.slots.set(name, entry);
    }
    return entry.slot.place(asset);
  }

  /**
   * Commits the slots shown by this frame and returns the one-shot deletion for slots that were
   * retired, moved to another position or are no longer shown. With `prune`, slots absent from
   * `placed` are also forgotten. Runs on every render, including cache hits.
   */
  reconcile(placed: IconPass['placed'], prune: boolean): string {
    let deletion = '';
    for (const slot of this.retired.splice(0)) deletion += slot.clearInline();
    for (const [name, entry] of this.slots) {
      const shown = placed.get(name);
      if (shown !== undefined) {
        if (entry.row !== undefined && (entry.row !== shown.row || entry.column !== shown.column)) deletion += entry.slot.clearInline();
        entry.row = shown.row;
        entry.column = shown.column;
        this.place(name, shown.harness);
        continue;
      }
      deletion += entry.slot.clearInline();
      entry.row = undefined;
      if (prune) this.slots.delete(name);
    }
    return deletion;
  }

  dispose(write: (data: string) => void): void {
    this.disposed = true;
    for (const slot of this.retired.splice(0)) slot.dispose(write);
    for (const { slot } of this.slots.values()) slot.dispose(write);
    this.slots.clear();
  }
}
