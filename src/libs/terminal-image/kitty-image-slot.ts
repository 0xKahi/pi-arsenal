import { allocateImageId, deleteKittyImage, encodeKitty, getCapabilities } from '@earendil-works/pi-tui';

export const ICON_COLUMNS = 2;
export const ICON_ROWS = 1;

const ESC = '\x1b';

function advance(columns: number): string {
  return columns > 0 ? `${ESC}[${columns}C` : '';
}

/**
 * One static Kitty image placed in a fixed cell slot. Each slot owns a stable image ID,
 * so repeated harnesses never share (or delete) each other's placement.
 */
export class KittyImageSlot {
  private readonly imageId = allocateImageId();
  private readonly escapes = new Map<string, string>();
  private placed = false;

  supported(): boolean {
    return getCapabilities().images === 'kitty';
  }

  /** Transmit-and-display sequence followed by a cursor advance over the image columns (no spaces). */
  place(base64: string): string {
    let placement = this.escapes.get(base64);
    if (placement === undefined) {
      placement = `${encodeKitty(base64, { columns: ICON_COLUMNS, rows: ICON_ROWS, imageId: this.imageId, moveCursor: false })}${advance(ICON_COLUMNS)}`;
      this.escapes.set(base64, placement);
    }
    this.placed = true;
    return placement;
  }

  /** Zero-width deletion to embed in a rendered line once; empty unless something is placed. */
  clearInline(): string {
    if (!this.placed) return '';
    this.placed = false;
    return deleteKittyImage(this.imageId);
  }

  /** Writes any pending deletion outside render. */
  dispose(write: (data: string) => void): void {
    const deletion = this.clearInline();
    if (deletion) write(deletion);
  }
}
