import type { P2pStatus } from './protocol.types';

export class FormatUtil {
  static formatDuration(since: number, now: number = Date.now()): string {
    const sec = Math.floor((now - since) / 1000);
    if (sec < 60) return `${sec}s`;
    if (sec < 3600) return `${Math.floor(sec / 60)}m`;
    return `${Math.floor(sec / 3600)}h`;
  }

  static formatStatus(status: P2pStatus, now: number = Date.now()): string {
    const dur = FormatUtil.formatDuration(status.since, now);
    if (status.kind === 'tool') return `tool:${status.toolName} (${dur})`;
    return `${status.kind} (${dur})`;
  }

  static statusDot(status: P2pStatus | undefined): string {
    if (!status) return '○';
    return status.kind === 'tool' ? '◆' : '●';
  }
}
