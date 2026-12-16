import { WebSocket } from 'ws';
import type { P2pCouncilLayoutConfig, PiVariant } from '../../../schemas/p2p-council.config.schema.ts';
import { KICKED_CLOSE_CODE } from '../constants.ts';
import type { P2pCouncilStateDeps } from '../p2p-council-state.ts';
import type { P2pIdentity } from '../protocol.types.ts';
import { type DetectedMux, type MuxType, stackDirection } from '../terminal-mux.ts';
import type { HostSession } from './council-host.ts';

interface PendingPiSpawn {
  role?: string;
  cwd?: string;
  variant: string;
  lineage: string[];
  pane?: DetectedMux;
  socket?: WebSocket;
  register?: () => void;
  resolve: (identity: P2pIdentity | undefined) => void;
}

export type SpawnedPaneSnapshot = DetectedMux & Pick<P2pIdentity, 'name'>;
export type SpawnResult<T = P2pIdentity> = { success: true; identity: T } | { success: false; error: string };

/** Tracks managed panes in split order, including those waiting for Pi registration. */
export class PiMemberSpawner {
  private readonly spawnedPanes = new Map<string, DetectedMux>();
  private readonly reservedSpawnNames = new Set<string>();
  private readonly pendingRebalances = new Set<MuxType>();
  private readonly holds = new Map<MuxType, { depth: number; dirty: boolean }>();
  private spawnQueue: Promise<unknown> = Promise.resolve();
  private readonly pendingPiSpawns = new Map<string, PendingPiSpawn>();

  constructor(
    readonly terminalMux: NonNullable<P2pCouncilStateDeps['terminalMux']>,
    readonly piJoinTimeoutMs: number,
    private readonly selfName: () => string,
    private readonly memberNames: () => Iterable<string>,
    private readonly isHosting: (session: HostSession) => boolean,
    private readonly getCouncilLayout: () => P2pCouncilLayoutConfig | undefined = () => undefined,
  ) {}

  paneFor(name: string): DetectedMux | undefined {
    return this.spawnedPanes.get(name);
  }

  recordPane(name: string, pane: DetectedMux, { rebalance = true } = {}): void {
    this.spawnedPanes.set(name, pane);
    if (rebalance) this.scheduleRebalance(pane.mux);
  }

  forgetPane(name: string, pane?: DetectedMux): void {
    const current = this.paneFor(name);
    if (!current || (pane && current !== pane)) return;
    this.spawnedPanes.delete(name);
    this.scheduleRebalance(current.mux);
  }

  reserveName(requested: string): string {
    const name = this.dedupeName(requested);
    this.reservedSpawnNames.add(name);
    return name;
  }

  releaseName(name: string): void {
    this.reservedSpawnNames.delete(name);
  }

  restorePanes(snapshots: readonly SpawnedPaneSnapshot[]): void {
    this.spawnedPanes.clear();
    for (const { name, mux, paneId } of snapshots) this.spawnedPanes.set(name, { mux, paneId });
  }

  claimRegistration(socket: WebSocket, identity: P2pIdentity, complete: (identity: P2pIdentity) => void): (() => void) | undefined {
    const spawn = this.pendingPiSpawns.get(identity.name);
    if (!spawn || spawn.socket) return undefined;
    spawn.socket = socket;
    spawn.register = () => {
      if (!spawn.pane || socket.readyState !== WebSocket.OPEN) return;
      Object.assign(identity, spawn.pane, { lineage: spawn.lineage, variant: spawn.variant, cwd: spawn.cwd ?? identity.cwd });
      if (spawn.role !== undefined) identity.role = identity.description = spawn.role || undefined;
      complete(identity);
      spawn.resolve(identity);
    };
    spawn.register();
    return () => {
      if (spawn.socket !== socket) return;
      spawn.socket = undefined;
      spawn.register = undefined;
    };
  }

  async spawn(
    requestedName: string,
    role: string | undefined,
    cwd: string | undefined,
    variant: string,
    variantConfig: PiVariant | undefined,
    caller: P2pIdentity,
    mux: DetectedMux,
    session: HostSession,
    stillConnected: () => boolean,
    cancelSpawns?: Set<() => void>,
  ): Promise<SpawnResult> {
    const inactive = () => (!this.isHosting(session) ? 'Council stopped hosting' : !stillConnected() ? 'Caller disconnected' : undefined);
    const name = this.reserveName(requestedName);
    const lineage = [...(caller.lineage ?? []), caller.name];
    const joined = Promise.withResolvers<P2pIdentity | undefined>();
    const cancel = () => joined.resolve(undefined);
    cancelSpawns?.add(cancel);
    const pending: PendingPiSpawn = { role, cwd, variant, lineage, resolve: joined.resolve };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let registered = false;
    try {
      const command = ['pi', '--council', session.name, '--council-member-name', name];
      if (role !== undefined) command.push('--council-member-role', role);
      if (variantConfig) {
        command.push('--provider', variantConfig.provider, '--model', variantConfig.modelId);
        if (variantConfig.reasoning) command.push('--thinking', variantConfig.reasoning);
        if (variantConfig.multiversePreset !== undefined) command.push(`--multiversePreset=${variantConfig.multiversePreset}`);
      }
      const splitError = await this.enqueueSpawn(undefined, async () => {
        const beforeTarget = inactive();
        if (beforeTarget) return beforeTarget;
        const split = await this.computeSpawnTarget(mux);
        const beforeSplit = inactive();
        if (beforeSplit) return beforeSplit;

        // The new Pi process can register before splitPane returns its pane ID.
        this.pendingPiSpawns.set(name, pending);
        const { paneId } = await this.terminalMux.splitPane({
          ...split,
          mux: mux.mux,
          cwd,
          command,
          env: { PI_COUNCIL_LINEAGE: JSON.stringify(lineage), PI_COUNCIL_MUX: mux.mux, PI_COUNCIL_VARIANT: variant },
        });
        pending.pane = { paneId, mux: mux.mux };
        const afterSplit = inactive();
        if (afterSplit) return afterSplit;
        this.recordPane(name, pending.pane);
        pending.register?.();
        timer = setTimeout(cancel, this.piJoinTimeoutMs);
        timer.unref?.();
        return undefined;
      });
      if (splitError) return { success: false, error: splitError };

      const identity = await joined.promise;
      // Once a peer has registered, it owns its pane even if the requester leaves.
      if (!identity) return { success: false, error: inactive() ?? 'Timed out waiting for Pi member to join council' };
      registered = true;
      return this.isHosting(session) ? { success: true, identity } : { success: false, error: 'Council stopped hosting' };
    } finally {
      cancelSpawns?.delete(cancel);
      if (timer) clearTimeout(timer);
      if (this.pendingPiSpawns.get(name) === pending) this.pendingPiSpawns.delete(name);
      this.releaseName(name);
      if (!registered) {
        pending.socket?.close(KICKED_CLOSE_CODE);
        if (pending.pane) {
          const pane = pending.pane;
          await this.holdRebalance(
            pane.mux,
            async () => {
              this.forgetPane(name, pane);
              await this.terminalMux.closePane(pane).catch(() => {});
            },
            { flush: true },
          );
        }
      }
    }
  }

  cancelJoins(): void {
    for (const pending of this.pendingPiSpawns.values()) pending.resolve(undefined);
    this.pendingPiSpawns.clear();
  }

  /** Prepare independently, then split and record in request order. */
  enqueueSpawn<P, T>(preparation: P | Promise<P>, spawn: (prepared: Awaited<P>) => T | Promise<T>): Promise<T> {
    // Failed preparation must not release the next split before the preceding one finishes.
    const pending = Promise.allSettled([this.spawnQueue, preparation] as const).then(([, prepared]) => {
      if (prepared.status === 'rejected') throw prepared.reason;
      return spawn(prepared.value);
    });
    this.spawnQueue = pending.catch(() => {});
    return pending;
  }

  async holdRebalance(mux: MuxType, fn: () => void | Promise<void>, { flush }: { flush: boolean }): Promise<void> {
    const hold = this.holds.get(mux) ?? { depth: 0, dirty: false };
    this.holds.set(mux, hold);
    hold.depth++;
    // A failed split may have created a pane but never reached recordPane.
    if (flush) hold.dirty = true;
    try {
      const result = fn();
      if (result) await result;
    } finally {
      if (--hold.depth === 0) {
        this.holds.delete(mux);
        if (flush && hold.dirty) this.scheduleRebalance(mux);
      }
    }
  }

  private scheduleRebalance(mux: MuxType): void {
    const hold = this.holds.get(mux);
    if (hold) {
      hold.dirty = true;
      return;
    }
    if (this.pendingRebalances.has(mux)) return;
    this.pendingRebalances.add(mux);
    // Never await a job queued behind the spawn that requested it.
    void this.enqueueSpawn(undefined, async () => {
      this.pendingRebalances.delete(mux);
      if (this.spawnedPanes.size < 2) return;
      const paneIds = await this.livePaneIds(mux);
      const activeHold = this.holds.get(mux);
      if (activeHold) {
        activeHold.dirty = true;
        return;
      }
      if (paneIds.length >= 2) await this.terminalMux.equalizePanes({ mux, paneIds, direction: stackDirection(mux, this.getCouncilLayout()) });
    }).catch(() => {});
  }

  private async livePaneIds(mux: MuxType): Promise<string[]> {
    const candidates = [...this.spawnedPanes.entries()].filter(([, pane]) => pane.mux === mux);
    const live = await Promise.all(candidates.map(([, pane]) => this.isPaneAlive(pane)));
    return candidates.flatMap(([name, pane], index) => (live[index] && this.spawnedPanes.get(name) === pane ? [pane.paneId] : []));
  }

  async computeSpawnTarget(caller: DetectedMux) {
    const liveSpawnedPaneIds = await this.livePaneIds(caller.mux);
    return this.terminalMux.computeSplitTarget({
      callerPaneId: caller.paneId,
      liveSpawnedPaneIds,
      mux: caller.mux,
      councilLayout: this.getCouncilLayout(),
    });
  }

  dedupeName(requested: string): string {
    const existing = new Set<string>([this.selfName(), ...this.memberNames(), ...this.reservedSpawnNames]);
    if (!existing.has(requested)) return requested;
    let i = 2;
    while (existing.has(`${requested}-${i}`)) i++;
    return `${requested}-${i}`;
  }

  async isPaneAlive(pane: DetectedMux): Promise<boolean> {
    try {
      return await this.terminalMux.isPaneAlive({ mux: pane.mux, paneId: pane.paneId });
    } catch {
      return false;
    }
  }
}
