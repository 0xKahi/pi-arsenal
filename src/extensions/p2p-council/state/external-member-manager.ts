import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodexVariant, ExternalHarness, ExternalVariant, HarnessDefaultModel } from '../../../schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../utils/path.util.ts';
import { ensureClaudeWorkspaceTrusted } from '../claude-trust.util.ts';
import {
  AGY_SETTINGS_SUFFIX,
  COUNCIL_MCP_SERVER_NAME,
  DEFAULT_EXTERNAL_READY_TIMEOUT_MS,
  EXTERNAL_LIVENESS_INTERVAL_MS,
  KICKED_CLOSE_CODE,
  P2P_CHAT_TOOL_NAME,
  P2P_LS_TOOL_NAME,
} from '../constants.ts';
import { ensureGeminiMcpBridge, removeGeminiSessionSettings, writeGeminiSessionSettings } from '../gemini-agy.util.ts';
import { ensureGeminiPiDocs } from '../gemini-pi-docs.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import { resolveClaudeDefaultModel, resolveCodexDefaultModel, resolveGeminiDefaultModel } from '../harness-defaults.util.ts';
import type { ChatMsg, ManageMemberResult, P2pIdentity, P2pStatus } from '../protocol.types.ts';
import type { CouncilRegistry } from '../registry.util.ts';
import type { DetectedMux } from '../terminal-mux.ts';
import { type MemberRoster, tokenMatches } from './connection-helpers.ts';
import type { HostSession } from './council-host.ts';
import { manageFailure } from './manage-rpc.ts';
import { renderPiDocs } from './pi-docs.ts';
import type { PiMemberSpawner, SpawnResult } from './pi-member-spawner.ts';

export type ChatDeliveryResult = { success: true } | { success: false; error: string };

export interface SpawnExternalOptions {
  harness: ExternalHarness;
  name: string;
  caller: string;
  callerPaneId: string;
  mux: DetectedMux['mux'];
  role?: string;
  cwd?: string;
  variant: string;
  variantConfig?: ExternalVariant | CodexVariant;
  lineage: string[];
}
type ExternalIdentity = P2pIdentity & DetectedMux & { harness: ExternalHarness };
export type ExternalSnapshot = { identity: ExternalIdentity; status?: P2pStatus };
type ExternalMemberFiles = { configPath?: string; settingsPath?: string };
type ExternalMember = ExternalMemberFiles & {
  identity: ExternalIdentity;
  token?: string;
  spillFiles: string[];
  lastDelivery?: Promise<ChatDeliveryResult>;
};
type SpawnExternalResult = SpawnResult<ExternalIdentity>;

export function isExternalIdentity(identity: P2pIdentity): identity is ExternalIdentity {
  return (identity.harness === 'claude' || identity.harness === 'gemini' || identity.harness === 'codex') && Boolean(identity.paneId && identity.mux);
}

async function getTrustedWorkspaceCwd(callerCwd: string, cwd: string): Promise<string | undefined> {
  try {
    const [callerWorkspace, resolvedCwd] = await Promise.all([
      PathUtil.resolveWorkspacePathAsync(callerCwd),
      PathUtil.resolveWorkspacePathAsync(cwd),
    ]);
    const relativeCwd = relative(callerWorkspace, resolvedCwd);
    if (relativeCwd !== '..' && !relativeCwd.startsWith(`..${sep}`) && !isAbsolute(relativeCwd)) return resolvedCwd;
  } catch {
    // If the workspace cannot be resolved, let the harness prompt for trust.
  }
  return undefined;
}

function geminiSettingsPath(configPath: string): string {
  // Non-.json suffix keeps the session settings out of registry discovery.
  return `${configPath}${AGY_SETTINGS_SUFFIX}`;
}

function removeMemberFile(path?: string): void {
  if (!path) return;
  try {
    rmSync(path, { force: true });
  } catch {
    // Best-effort cleanup.
  }
}

interface ExternalMemberManagerDeps {
  registry: CouncilRegistry;
  panes: PiMemberSpawner;
  roster: MemberRoster;
  cwd: string;
  geminiHomeDir?: string;
  claudeReadyTimeoutMs?: number;
  externalReadyTimeoutMs?: number;
  trustClaudeWorkspace?: (cwd: string) => void | Promise<void>;
  resolveCodexDefaults?: () => HarnessDefaultModel;
  resolveClaudeDefaultModel?: (cwd: string) => HarnessDefaultModel;
  memberIdentity: (name: string) => P2pIdentity | undefined;
  session: () => HostSession | undefined;
  isHosting: (session: HostSession) => boolean;
  announceJoined: (identity: P2pIdentity) => void;
  announceRemoved: (name: string, excludeName?: string) => void;
  closeMemberSocket: (name: string, code: number) => void;
}

export class ExternalMemberManager {
  private readonly registry: CouncilRegistry;
  private readonly externalMembers = new Map<string, ExternalMember>();
  private readonly kickingMembers = new Map<P2pIdentity, string>();
  private readonly pendingExternalReady = new Map<string, (ready: boolean) => void>();
  private externalLivenessTimer: ReturnType<typeof setInterval> | null = null;
  private externalLivenessRunning = false;
  private readonly geminiHomeDir?: string;
  private readonly claudeReadyTimeoutMs: number;
  private readonly externalReadyTimeoutMs: number;
  private readonly trustClaudeWorkspace: NonNullable<ExternalMemberManagerDeps['trustClaudeWorkspace']>;
  private readonly resolveClaudeDefaultModel: NonNullable<ExternalMemberManagerDeps['resolveClaudeDefaultModel']>;

  constructor(private readonly deps: ExternalMemberManagerDeps) {
    this.registry = deps.registry;
    this.geminiHomeDir = deps.geminiHomeDir;
    this.externalReadyTimeoutMs = deps.externalReadyTimeoutMs ?? deps.claudeReadyTimeoutMs ?? DEFAULT_EXTERNAL_READY_TIMEOUT_MS;
    this.claudeReadyTimeoutMs = deps.claudeReadyTimeoutMs ?? this.externalReadyTimeoutMs;
    this.trustClaudeWorkspace = deps.trustClaudeWorkspace ?? ensureClaudeWorkspaceTrusted;
    this.resolveClaudeDefaultModel = deps.resolveClaudeDefaultModel ?? (cwd => resolveClaudeDefaultModel({ cwd }));
  }

  has(name: string): boolean {
    return this.externalMembers.has(name);
  }

  authenticate(bearer: string): string | undefined {
    let caller: string | undefined;
    for (const member of this.externalMembers.values()) {
      if (!member.token || !tokenMatches(bearer, member.token)) continue;
      // A legacy shared council token cannot identify an individual caller.
      if (caller !== undefined) return undefined;
      caller = member.identity.name;
    }
    return caller;
  }

  memberReady(name: string): void {
    this.pendingExternalReady.get(name)?.(true);
  }

  kickActor(identity: P2pIdentity): string | undefined {
    return this.kickingMembers.get(identity);
  }

  deliverChat(msg: ChatMsg): Promise<ChatDeliveryResult> | undefined {
    const member = this.externalMembers.get(msg.to);
    if (!member) return undefined;
    if (member.identity.mux !== 'tmux') return this.deliverExternalChat(member, msg);

    // Keep each paste and its Enter together. A queued send checks the
    // original membership again on dispatch, even if the name has been reused.
    const send = () => this.deliverExternalChat(member, msg);
    member.lastDelivery = member.lastDelivery ? member.lastDelivery.then(send, send) : send();
    return member.lastDelivery;
  }

  restore(session: HostSession, snapshots: readonly ExternalSnapshot[]): void {
    for (const { identity, status } of snapshots) {
      const configPath = this.registry.findMcpConfig(session.name, identity.name);
      const recoveredToken = configPath ? this.registry.readMcpConfigToken(configPath) : undefined;
      const files: ExternalMemberFiles = { configPath };
      if (identity.harness !== 'claude') {
        if (identity.harness === 'gemini' && configPath) files.settingsPath = geminiSettingsPath(configPath);
        if (!recoveredToken) {
          this.removeExternalMemberFiles(files);
          void this.deps.panes.terminalMux.closePane({ mux: identity.mux, paneId: identity.paneId }).catch(() => {});
          continue;
        }
      }
      this.storeExternalMember(identity, recoveredToken ?? session.token, files, { status, rebalance: false });
    }
  }

  reset(): void {
    for (const [name, { identity }] of this.externalMembers) {
      void this.deps.panes.holdRebalance(
        identity.mux,
        () => {
          this.removeExternalMember(name);
        },
        { flush: false },
      );
    }
    this.stopExternalLiveness();
    this.cancelExternalReadyWaits();
  }

  async kick(name: string, caller: string, session: HostSession): Promise<ManageMemberResult> {
    const target = this.deps.roster.identities.get(name);
    if (!target) return manageFailure(name, `Member "${name}" not found in council`);
    if (!target.lineage?.includes(caller)) return manageFailure(name, 'Permission denied: you can only kick members in your lineage');
    if (this.kickingMembers.has(target)) return manageFailure(name, `Member "${name}" is already being removed`);
    const result: ManageMemberResult = { name, ok: true, harness: HarnessCatalog.harnessOf(target), paneId: target.paneId };
    this.kickingMembers.set(target, caller);
    try {
      // Use tracked panes rather than the target's current registration metadata.
      const pane = this.deps.panes.paneFor(name);
      if (pane) {
        try {
          await this.deps.panes.terminalMux.closePane({ mux: pane.mux, paneId: pane.paneId });
        } catch (error) {
          if (await this.deps.panes.isPaneAlive(pane)) throw error;
        }
      }
      if (!this.deps.isHosting(session)) return manageFailure(name, 'Council stopped hosting');
      if (this.deps.roster.identities.get(name) === target) {
        if (!this.removeExternalMember(name, caller)) {
          this.deps.closeMemberSocket(name, KICKED_CLOSE_CODE);
          this.deps.announceRemoved(name, caller);
        }
      }
      return result;
    } finally {
      this.kickingMembers.delete(target);
    }
  }

  async spawn(
    options: SpawnExternalOptions,
    session: HostSession,
    stillConnected: () => boolean,
    cancelSpawns?: Set<() => void>,
  ): Promise<SpawnExternalResult> {
    const { name: councilName, port: councilPort } = session;
    const { harness, variantConfig } = options;
    const inactive = () => (!this.deps.isHosting(session) ? 'not_host' : !stillConnected() ? 'Caller disconnected' : undefined);
    const caller = this.deps.memberIdentity(options.caller);
    if (!caller) return { success: false, error: 'caller_not_found' };
    const name = this.deps.panes.reserveName(options.name);
    const role = options.role || undefined;
    const callerCwd = caller.cwd ?? this.deps.cwd;
    const cwd = options.cwd ?? callerCwd;
    const memberToken = randomBytes(32).toString('hex');
    const mux = { mux: options.mux, paneId: options.callerPaneId };
    let files: ExternalMemberFiles = {};
    let pane: DetectedMux | undefined;
    let identity: ExternalIdentity | undefined;
    let succeeded = false;
    const cancel = () => this.pendingExternalReady.get(name)?.(false);
    try {
      const prepare = async () => {
        const configPath = await this.registry.writeMcpConfig({ name: councilName, port: councilPort, token: memberToken }, name);
        files.configPath = configPath;
        const afterConfig = inactive();
        if (afterConfig) throw new Error(afterConfig);
        const prompt = [
          `You are member ${JSON.stringify(name)} of the council ${JSON.stringify(councilName)}.`,
          role ? `Your role: ${role}` : 'No specific role was assigned.',
        ];
        if (harness === 'codex') {
          const endpoint = `http://127.0.0.1:${councilPort}/mcp?member=${encodeURIComponent(name)}`;
          prompt.push(
            `Use the council MCP server "${COUNCIL_MCP_SERVER_NAME}" with ${P2P_LS_TOOL_NAME} to list members and ${P2P_CHAT_TOOL_NAME}({ requests: [{ to, message }] }) to message or reply asynchronously.`,
            'Wait for council messages before acting unless your role requires immediate action.',
            '',
            renderPiDocs(),
          );
          const launcher = fileURLToPath(new URL('../codex-launcher.mjs', import.meta.url));
          const command = [
            process.execPath,
            launcher,
            configPath,
            endpoint,
            variantConfig?.model ?? '',
            variantConfig?.effort ?? '',
            prompt.join('\n'),
          ];
          const model = variantConfig?.model ?? (this.deps.resolveCodexDefaults ?? resolveCodexDefaultModel)().model ?? 'default';
          return { command, model };
        }
        const command = harness === 'gemini' ? ['env', `P2P_COUNCIL_MCP_CONFIG=${configPath}`, 'agy'] : ['claude', '--name', name];
        if (variantConfig?.model) command.push('--model', variantConfig.model);
        if (variantConfig?.effort) command.push('--effort', variantConfig.effort);
        const trustedWorkspaceCwd = await getTrustedWorkspaceCwd(callerCwd, cwd);
        if (harness === 'gemini') {
          await ensureGeminiPiDocs({ docs: renderPiDocs(), homeDir: this.geminiHomeDir });
          await ensureGeminiMcpBridge({ homeDir: this.geminiHomeDir });
          const settingsPath = geminiSettingsPath(configPath);
          await writeGeminiSessionSettings({ filePath: settingsPath, trustedWorkspaceCwd });
          files.settingsPath = settingsPath;
          prompt.push(
            `Use the council MCP server "${COUNCIL_MCP_SERVER_NAME}" with ${P2P_LS_TOOL_NAME} to list members and ${P2P_CHAT_TOOL_NAME}({ requests: [{ to, message }] }) to message or reply to them.`,
            'Wait for council messages before acting unless your role requires immediate action.',
          );
          command.push('--settings', settingsPath, '--prompt-interactive', prompt.join('\n'));
        } else {
          prompt.push(
            `Use ${HarnessCatalog.mcpToolName(harness, P2P_LS_TOOL_NAME)} to list council members and ${HarnessCatalog.replyToolName(harness)}({ requests: [{ to, message }] }) to message or reply to them.`,
            '',
            renderPiDocs(),
          );
          command.push(
            '--mcp-config',
            configPath,
            '--allowedTools',
            `mcp__${COUNCIL_MCP_SERVER_NAME}__*`,
            '--append-system-prompt',
            prompt.join('\n'),
          );
          if (trustedWorkspaceCwd !== undefined) {
            try {
              await this.trustClaudeWorkspace(cwd);
            } catch {
              // If the trust preference could not be saved, Claude can still prompt in its pane.
            }
          }
        }
        const model =
          variantConfig?.model ??
          (harness === 'gemini' ? resolveGeminiDefaultModel({ homeDir: this.geminiHomeDir }).model : this.resolveClaudeDefaultModel(cwd).model) ??
          'default';
        return { command, model };
      };

      const member = await this.deps.panes.enqueueSpawn(prepare(), async ({ command, model }) => {
        const beforeTarget = inactive();
        if (beforeTarget) throw new Error(beforeTarget);
        const split = await this.deps.panes.computeSpawnTarget(mux);
        const beforeSplit = inactive();
        if (beforeSplit) throw new Error(beforeSplit);
        const { paneId } = await this.deps.panes.terminalMux.splitPane({ ...split, cwd, mux: options.mux, command });
        pane = { paneId, mux: options.mux };
        const afterSplit = inactive();
        if (afterSplit) throw new Error(afterSplit);

        const member: ExternalIdentity = {
          name,
          role,
          description: role,
          cwd,
          harness,
          variant: options.variant,
          model,
          lineage: options.lineage,
          ...pane,
        };
        this.storeExternalMember(member, memberToken, files);
        identity = member;
        files = {}; // The registered member now owns the files.
        return member;
      });

      const afterRecord = inactive();
      if (afterRecord) return { success: false, error: afterRecord };
      const timeoutMs = harness === 'claude' ? this.claudeReadyTimeoutMs : this.externalReadyTimeoutMs;
      const ready = timeoutMs > 0 ? this.waitForExternalReady(name, timeoutMs) : undefined;
      if (ready) cancelSpawns?.add(cancel);
      this.deps.announceJoined(member);

      if (ready) {
        const connected = await ready;
        const label = HarnessCatalog.label(harness);
        const getReadinessError = () =>
          inactive() ?? (this.externalMembers.get(name)?.identity !== member ? `${label} member was removed before becoming ready` : undefined);
        const readinessError = getReadinessError();
        if (readinessError) return { success: false, error: readinessError };
        if (!connected) {
          const alive = await this.deps.panes.isPaneAlive(member);
          const readinessError = getReadinessError();
          if (readinessError) return { success: false, error: readinessError };
          if (!alive) return { success: false, error: `${label} pane exited before connecting to council MCP` };
        }
      }
      succeeded = true;
      return { success: true, identity: member };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      cancelSpawns?.delete(cancel);
      this.deps.panes.releaseName(name);
      this.removeExternalMemberFiles(files);
      if (!succeeded && pane) {
        const tracked = identity !== undefined && this.externalMembers.get(name)?.identity === identity;
        if (tracked || !identity || !this.deps.isHosting(session)) {
          const failedPane = pane;
          await this.deps.panes.holdRebalance(
            failedPane.mux,
            async () => {
              if (tracked) this.removeExternalMember(name);
              await this.deps.panes.terminalMux.closePane(failedPane).catch(() => {});
            },
            { flush: true },
          );
        }
      }
    }
  }

  private waitForExternalReady(name: string, timeoutMs: number): Promise<boolean> {
    return new Promise(resolve => {
      const finish = (ready: boolean) => {
        clearTimeout(timer);
        this.pendingExternalReady.delete(name);
        resolve(ready);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      timer.unref?.();
      this.pendingExternalReady.set(name, finish);
    });
  }

  private cancelExternalReadyWaits(): void {
    for (const settle of this.pendingExternalReady.values()) settle(false);
    this.pendingExternalReady.clear();
  }

  private storeExternalMember(
    identity: ExternalIdentity,
    token: string | undefined,
    files: ExternalMemberFiles,
    { status, rebalance = true }: { status?: P2pStatus; rebalance?: boolean } = {},
  ): void {
    this.externalMembers.set(identity.name, { identity, token, ...files, spillFiles: [] });
    this.deps.panes.recordPane(identity.name, identity, { rebalance });
    this.deps.roster.identities.set(identity.name, identity);
    this.deps.roster.statuses.set(identity.name, status ?? { kind: 'idle', since: Date.now() });
    if (this.externalLivenessTimer) return;
    this.externalLivenessTimer = setInterval(() => void this.checkExternalLiveness(), EXTERNAL_LIVENESS_INTERVAL_MS);
    this.externalLivenessTimer.unref?.();
  }

  /** Remove an external member after its pane exits or has been closed by a kick. */
  removeExternalMember(name: string, excludeName?: string): boolean {
    const member = this.externalMembers.get(name);
    if (!member) return false;
    this.externalMembers.delete(name);
    this.pendingExternalReady.get(name)?.(false);
    if (this.externalMembers.size === 0) this.stopExternalLiveness();
    this.removeExternalMemberFiles(member);
    for (const filePath of member.spillFiles) removeMemberFile(filePath);
    this.deps.announceRemoved(name, excludeName ?? this.kickingMembers.get(member.identity));
    return true;
  }

  private removeExternalMemberFiles({ configPath, settingsPath }: ExternalMemberFiles): void {
    removeMemberFile(configPath);
    if (settingsPath) {
      try {
        removeGeminiSessionSettings(settingsPath);
      } catch {
        // Best-effort cleanup.
      }
    }
  }

  private stopExternalLiveness(): void {
    if (this.externalLivenessTimer) clearInterval(this.externalLivenessTimer);
    this.externalLivenessTimer = null;
  }

  private async checkExternalLiveness(): Promise<void> {
    if (this.externalLivenessRunning || !this.deps.session()) return;
    this.externalLivenessRunning = true;
    try {
      await Promise.all(
        [...this.externalMembers.values()].map(async member => {
          if (
            !(await this.deps.panes.isPaneAlive(member.identity)) &&
            this.deps.session() &&
            this.externalMembers.get(member.identity.name) === member
          ) {
            this.removeExternalMember(member.identity.name);
          }
        }),
      );
    } finally {
      this.externalLivenessRunning = false;
    }
  }

  private async deliverExternalChat(member: ExternalMember, msg: ChatMsg): Promise<ChatDeliveryResult> {
    const { paneId, mux, name, harness } = member.identity;
    const replyTool = HarnessCatalog.replyToolName(harness);
    try {
      if (!this.deps.session() || this.externalMembers.get(name) !== member) throw new Error('member has left the council');
      await this.deps.panes.terminalMux.sendText({
        paneId,
        mux,
        ...(harness === 'codex' && mux === 'tmux' ? { tmuxSubmitDelayMs: 1000 } : {}),
        text: `[Council message from ${JSON.stringify(msg.from)}]: ${msg.content} (Reply using the ${replyTool} tool.)`,
        onSpillFile: filePath => {
          if (this.externalMembers.get(name) === member) member.spillFiles.push(filePath);
          else removeMemberFile(filePath);
        },
      });
      return { success: true };
    } catch {
      if (
        this.deps.session() &&
        this.externalMembers.get(name) === member &&
        !(await this.deps.panes.isPaneAlive(member.identity)) &&
        this.externalMembers.get(name) === member
      ) {
        this.removeExternalMember(name);
      }
      const label = HarnessCatalog.label(harness);
      return { success: false, error: `Could not deliver to ${label} member "${name}": pane unavailable` };
    }
  }
}
