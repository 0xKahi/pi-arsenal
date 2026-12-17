import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { type P2pCouncilConfig, P2pCouncilConfigSchema } from '../../../schemas/p2p-council.config.schema.ts';
import { MANAGE_RPC_BASE_TIMEOUT_MS } from '../constants.ts';
import { CouncilValidation } from '../council-validation.util.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { ManageMembersRequest } from '../p2p-council-state.ts';
import {
  type ManageAddMemberSpec,
  ManageAddMemberSpecSchema,
  ManageKickMemberSpecSchema,
  type ManageMemberResult,
  type ManageRequestMsg,
  type ManageResponseMsg,
  type P2pIdentity,
} from '../protocol.types.ts';
import { type DetectedMux, detectTerminalMux } from '../terminal-mux.ts';
import type { HostSession } from './council-host.ts';
import type { ExternalMemberManager } from './external-member-manager.ts';
import type { PiMemberSpawner } from './pi-member-spawner.ts';

interface PendingManageResponse {
  request: ManageRequestMsg;
  kickTargets?: Map<string, P2pIdentity | undefined>;
  resolve: (response: ManageResponseMsg) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_MANAGE_CONFIG = P2pCouncilConfigSchema.parse({});

export function manageFailure(name: string, error: string): ManageMemberResult {
  return { name, ok: false, error: error.slice(0, 1000) };
}

function failedManageResponse(request: ManageRequestMsg, error: string): ManageResponseMsg {
  return { type: 'manage_response', id: request.id, action: request.action, results: request.members.map(({ name }) => manageFailure(name, error)) };
}

interface ManageRpcDeps {
  getConfig?: () => P2pCouncilConfig;
  detectMux?: () => DetectedMux | undefined;
  cwd: string;
  panes: PiMemberSpawner;
  external: ExternalMemberManager;
  hostSession: () => HostSession | undefined;
  selfName: () => string;
  hostIdentity: (name: string) => P2pIdentity | undefined;
  clientSocket: () => WebSocket | null;
  clientIdentity: (name: string) => P2pIdentity | undefined;
  forgetClientMember: (name: string) => void;
  onChange: () => void;
}

export class ManageRpc {
  private readonly pendingManageResponses = new Map<string, PendingManageResponse>();
  private readonly getConfig: () => P2pCouncilConfig;
  private readonly detectMux: () => DetectedMux | undefined;

  constructor(private readonly deps: ManageRpcDeps) {
    this.getConfig = deps.getConfig ?? (() => DEFAULT_MANAGE_CONFIG);
    this.detectMux = deps.detectMux ?? detectTerminalMux;
  }

  managementAvailable(): boolean {
    return this.deps.getConfig?.().enabled !== false && Boolean(this.detectMux());
  }

  receiveResponse(msg: ManageResponseMsg): void {
    const pending = this.pendingManageResponses.get(msg.id);
    if (pending?.request.action === msg.action && pending.request.members.length === msg.results.length) this.finishManageRequest(msg.id, msg);
  }

  memberJoined(identity: P2pIdentity): void {
    for (const { kickTargets } of this.pendingManageResponses.values()) {
      if (kickTargets?.has(identity.name) && !kickTargets.get(identity.name)) kickTargets.set(identity.name, identity);
    }
  }

  async manageMembers(request: ManageMembersRequest, opts?: { config?: P2pCouncilConfig; detectedMux?: DetectedMux }): Promise<ManageResponseMsg> {
    const id = randomUUID();
    const mux = request.action === 'add' ? (opts?.detectedMux ?? this.detectMux()) : undefined;
    const wire: ManageRequestMsg =
      request.action === 'add'
        ? { ...request, type: 'manage_request', id, callerMux: mux?.mux, callerPaneId: mux?.paneId, callerCwd: this.deps.cwd }
        : { ...request, type: 'manage_request', id };
    if (this.deps.hostSession() !== undefined) {
      const host = this.deps.hostSession();
      return this.executeManageRequest(wire, this.deps.selfName(), () => !!host && this.deps.hostSession() === host, opts?.config);
    }
    const socket = this.deps.clientSocket();
    if (socket?.readyState !== WebSocket.OPEN) return failedManageResponse(wire, 'Not connected to a council');

    // Keep malformed entries local so the strict wire schema cannot reject the whole batch.
    const invalid = new Map<number, ManageMemberResult>();
    wire.members.forEach((member, index) => {
      const error = wire.action === 'add' ? CouncilValidation.validateMemberName(member.name) : undefined;
      const schema = wire.action === 'add' ? ManageAddMemberSpecSchema : ManageKickMemberSpecSchema;
      if (error || !schema.safeParse(member).success) invalid.set(index, manageFailure(member.name, error ?? 'Invalid member specification'));
    });
    const valid: ManageRequestMsg = { ...wire, members: wire.members.filter((_, index) => !invalid.has(index)) };
    const response = valid.members.length ? await this.sendManageRequest(socket, valid) : failedManageResponse(valid, 'No members to manage');
    let index = 0;
    return {
      ...response,
      results: wire.members.map((member, i) => invalid.get(i) ?? response.results[index++] ?? manageFailure(member.name, 'Missing result')),
    };
  }

  private sendManageRequest(socket: WebSocket, request: ManageRequestMsg): Promise<ManageResponseMsg> {
    return new Promise(resolve => {
      const timeout = MANAGE_RPC_BASE_TIMEOUT_MS + (request.action === 'add' ? request.members.length * this.deps.panes.piJoinTimeoutMs : 0);
      const timer = setTimeout(
        () => this.finishManageRequest(request.id, failedManageResponse(request, 'Timed out waiting for council host')),
        timeout,
      );
      timer.unref?.();
      const kickTargets = request.action === 'kick' ? new Map(request.members.map(({ name }) => [name, this.deps.clientIdentity(name)])) : undefined;
      this.pendingManageResponses.set(request.id, { request, kickTargets, resolve, timer });
      socket.send(JSON.stringify(request), error => {
        if (error) this.finishManageRequest(request.id, failedManageResponse(request, 'Could not send request to council host'));
      });
    });
  }

  private finishManageRequest(id: string, result: ManageResponseMsg): void {
    const pending = this.pendingManageResponses.get(id);
    if (!pending) return;
    this.pendingManageResponses.delete(id);
    clearTimeout(pending.timer);
    let changed = false;
    if (pending.kickTargets) {
      // The actor learns of the removal from the RPC rather than receiving a broadcast.
      for (const member of result.results) {
        const target = pending.kickTargets.get(member.name);
        if (!member.ok || !target || this.deps.clientIdentity(member.name) !== target) continue;
        this.deps.forgetClientMember(member.name);
        changed = true;
      }
    }
    if (changed) this.deps.onChange();
    pending.resolve(result);
  }

  cancel(): void {
    for (const { request } of this.pendingManageResponses.values()) {
      this.finishManageRequest(request.id, failedManageResponse(request, 'Disconnected from council host'));
    }
  }

  async executeManageRequest(
    request: ManageRequestMsg,
    callerName: string,
    stillConnected: () => boolean,
    configOverride?: P2pCouncilConfig,
    cancelSpawns?: Set<() => void>,
  ): Promise<ManageResponseMsg> {
    const results: ManageMemberResult[] = [];
    const response: ManageResponseMsg = { type: 'manage_response', action: request.action, id: request.id, results };
    const caller = this.deps.hostIdentity(callerName);
    if (!caller) return failedManageResponse(request, 'Caller is not registered with the council');
    try {
      if (request.action === 'add') {
        const config = configOverride ?? this.getConfig();
        const mux =
          this.deps.panes.paneFor(callerName) ??
          (request.callerMux && request.callerPaneId ? { mux: request.callerMux, paneId: request.callerPaneId } : undefined);
        response.results = await Promise.all(
          request.members.map(async member => {
            try {
              return await this.addManagedMember(member, config, caller, mux, request.callerCwd, stillConnected, cancelSpawns);
            } catch (error) {
              return manageFailure(member.name, error instanceof Error ? error.message : String(error));
            }
          }),
        );
      } else {
        for (const { name } of request.members) {
          try {
            const session = this.deps.hostSession();
            results.push(
              session && stillConnected() ? await this.deps.external.kick(name, callerName, session) : manageFailure(name, 'Caller disconnected'),
            );
          } catch (error) {
            results.push(manageFailure(name, error instanceof Error ? error.message : String(error)));
          }
        }
      }
      return response;
    } catch (error) {
      return failedManageResponse(request, error instanceof Error ? error.message : String(error));
    }
  }

  private async addManagedMember(
    spec: ManageAddMemberSpec,
    config: P2pCouncilConfig,
    caller: P2pIdentity,
    mux: DetectedMux | undefined,
    callerCwd: string | undefined,
    stillConnected: () => boolean,
    cancelSpawns?: Set<() => void>,
  ): Promise<ManageMemberResult> {
    const { name, role } = spec;
    const error = CouncilValidation.validateMemberName(name);
    if (error) return manageFailure(name, error);
    const harness = HarnessCatalog.harnessOf(spec);
    const allowedHarnesses = HarnessCatalog.allowedHarnesses(config);
    if (!allowedHarnesses.includes(harness)) {
      return manageFailure(name, `Harness "${harness}" is not allowed. Allowed harnesses: ${allowedHarnesses.join(', ')}`);
    }
    const variant = spec.variant ?? 'default';
    const variants = config.variants[harness];
    if (variant !== 'default' && !Object.hasOwn(variants, variant)) {
      const allowed = [...new Set(['default', ...Object.keys(variants)])];
      return manageFailure(name, `Unknown ${harness} variant "${variant}". Allowed variants: ${allowed.join(', ')}`);
    }
    if (!ManageAddMemberSpecSchema.safeParse(spec).success) return manageFailure(name, 'Invalid member specification');
    const host = this.deps.hostSession();
    if (!host || !stillConnected()) return manageFailure(name, 'Caller disconnected');
    if (!mux) return manageFailure(name, 'Adding members requires a rex or tmux pane');
    const cwd = spec.cwd ?? callerCwd ?? caller.cwd;
    const result =
      harness !== 'pi'
        ? await this.deps.external.spawn(
            {
              harness,
              name,
              caller: caller.name,
              callerPaneId: mux.paneId,
              mux: mux.mux,
              cwd,
              role,
              lineage: [...(caller.lineage ?? []), caller.name],
              variant,
              variantConfig: variant === 'default' ? undefined : config.variants[harness][variant],
            },
            host,
            stillConnected,
            cancelSpawns,
          )
        : await this.deps.panes.spawn(
            name,
            role,
            cwd,
            variant,
            variant === 'default' ? undefined : config.variants.pi[variant],
            caller,
            mux,
            host,
            stillConnected,
            cancelSpawns,
          );
    if (!result.success) return manageFailure(name, result.error);
    return {
      name: result.identity.name,
      ok: true,
      harness,
      variant,
      role: result.identity.role,
      cwd: result.identity.cwd,
      paneId: result.identity.paneId,
    };
  }
}
