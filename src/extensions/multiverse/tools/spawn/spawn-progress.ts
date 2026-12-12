import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { ChildInteractionStatus, ChildTelemetry } from '../../results/child-interaction.ts';

/**
 * Observed lifecycle phase of one task.
 *
 * `queued` and `waiting` are deliberately distinct: a queued task has been admitted but
 * holds no concurrency slot and has no running timer, while a waiting task has started
 * and simply has not called a tool yet.
 */
export type TaskPhase = 'queued' | 'waiting' | 'running' | 'replied' | 'failed';

/** One observed tool call. Tool *outputs* are never recorded, only names and inputs. */
export interface ToolTrailEntry {
  tool: string;
  /** Summarized and length-capped at store time, never at render time. */
  input?: string;
  isError?: boolean;
}

export interface TaskProgress {
  index: number;
  label: string;
  /** Resolved subagent name; a `continue` task has none until its target resolves. */
  agent?: string;
  action: 'create' | 'continue';
  /** Resolved `provider/model-id`; absent until the task takes a slot and resolves its model. */
  model?: string;
  thinkingLevel?: string;
  /** Live context occupancy of the child's branch; `null`/absent when unknown. User-only. */
  contextTokens?: number | null;
  contextWindow?: number;
  /** Display set: granted skills the child's definition does not already declare. */
  grantedSkills?: string[];
  /** Previously granted skills dropped because they no longer resolve. */
  droppedSkills?: string[];
  phase: TaskPhase;
  /** Terminal interaction status, once settled. Distinguishes failure from abort. */
  outcome?: ChildInteractionStatus;
  /** Epoch ms when the task acquired a slot. Absent while queued, so no timer runs. */
  startedAt?: number;
  settledAt?: number;
  toolUses: number;
  currentTool?: string;
  currentToolInput?: string;
  /** True between `tool_execution_start` and its matching `tool_execution_end`. */
  toolRunning: boolean;
  /** Terminal outcome of the most recently completed tool call. */
  lastToolError?: boolean;
  trail: ToolTrailEntry[];
  error?: string;
}

/** Bounds on what a spawn call persists into parent tool details. */
export const MAX_TOOL_TRAIL_ENTRIES = 12;
export const MAX_TOOL_INPUT_CHARS = 80;

/**
 * Aggregates child events into per-task progress.
 *
 * Only `agent_start`, `agent_end`, `tool_execution_start`, and `tool_execution_end` are
 * observed, and only tool names plus summarized inputs are recorded: child conversation
 * messages and tool results never leak into the parent through progress updates.
 *
 * This is a live activity display, not an account of record (design D17). The child's own
 * session file remains the single source of truth for what a child actually did.
 */
export class SpawnProgress {
  private readonly tasks: TaskProgress[];
  /** Running tool calls per task, so completion never scans other tasks' calls. */
  private readonly runningTools: Array<Map<string, ToolTrailEntry>>;
  /** Per-task snapshot cache: unchanged tasks reuse the same (immutable-by-convention) object. */
  private readonly snapshots: Array<TaskProgress | undefined>;
  private readonly versions: number[];
  private batchVersion = 0;
  private now: () => number;

  constructor(tasks: Array<Pick<TaskProgress, 'label' | 'agent' | 'action'>>, now: () => number = Date.now) {
    this.now = now;
    this.runningTools = tasks.map(() => new Map());
    this.snapshots = tasks.map(() => undefined);
    this.versions = tasks.map(() => 0);
    this.tasks = tasks.map((task, index) => ({
      index,
      label: task.label,
      agent: task.agent,
      action: task.action,
      phase: 'queued',
      toolUses: 0,
      toolRunning: false,
      trail: [],
    }));
  }

  /** Bumped on every mutation of any task. */
  get version(): number {
    return this.batchVersion;
  }

  /** Bumped on every mutation of one task; 0 for unknown indexes. */
  taskVersion(index: number): number {
    return this.versions[index] ?? 0;
  }

  private touch(index: number): void {
    this.versions[index] = (this.versions[index] ?? 0) + 1;
    this.snapshots[index] = undefined;
    this.batchVersion += 1;
  }

  /** A task moves from queued to waiting the moment it acquires a concurrency slot. */
  start(index: number): void {
    const task = this.tasks[index];
    if (!task) return;
    task.phase = 'waiting';
    task.startedAt = this.now();
    this.touch(index);
  }

  /** A `continue` task learns its subagent only after the continuation target resolves. */
  resolveAgent(index: number, agent: string): void {
    const task = this.tasks[index];
    if (!task) return;
    task.agent = agent;
    this.touch(index);
  }

  /** Called once the task's model and thinking level resolve after it takes a slot. */
  resolveModel(index: number, model: string, thinkingLevel?: string): void {
    const task = this.tasks[index];
    if (!task) return;
    task.model = model;
    task.thinkingLevel = thinkingLevel;
    this.touch(index);
  }

  /**
   * Live context occupancy from the child's runtime. Returns whether the value changed so
   * callers publish only then; ignored once the task has settled.
   */
  updateContext(index: number, usage: Pick<ChildTelemetry, 'contextTokens' | 'contextWindow'>): boolean {
    const task = this.tasks[index];
    if (!task || task.outcome) return false;
    const tokens = usage.contextTokens;
    const window = usage.contextWindow;
    if (task.contextTokens === tokens && task.contextWindow === window) return false;
    task.contextTokens = tokens;
    task.contextWindow = window;
    this.touch(index);
    return true;
  }

  /** `granted` is the display set (granted minus definition skills); empty arrays are omitted. */
  resolveSkills(index: number, granted: readonly string[], dropped: readonly string[] = []): void {
    const task = this.tasks[index];
    if (!task) return;
    task.grantedSkills = granted.length > 0 ? [...granted] : undefined;
    task.droppedSkills = dropped.length > 0 ? [...dropped] : undefined;
    this.touch(index);
  }

  /**
   * Returns whether visible progress changed. Children stream a `message_update` per token,
   * so callers publish only on `true`; the component's own timer keeps spinners and elapsed
   * time moving between changes.
   */
  observe(index: number, event: AgentSessionEvent): boolean {
    const task = this.tasks[index];
    if (!task || task.outcome) return false;
    if (event.type === 'agent_start') {
      if (task.phase === 'queued') task.startedAt ??= this.now();
      task.phase = task.currentTool ? 'running' : 'waiting';
      task.settledAt = undefined;
      this.touch(index);
      return true;
    }
    if (event.type === 'agent_end') {
      // The runtime settles the authoritative outcome after retries and cleanup.
      // Do not briefly advertise a reply for an error/aborted low-level run.
      return false;
    }
    if (event.type === 'tool_execution_start') {
      task.phase = 'running';
      task.toolUses += 1;
      task.toolRunning = true;
      task.currentTool = event.toolName;
      task.currentToolInput = summarizeToolInput(event.args);
      task.lastToolError = undefined;
      const entry: ToolTrailEntry = { tool: event.toolName, input: task.currentToolInput };
      task.trail.push(entry);
      // Keep only the newest calls so a long-running child cannot grow parent details.
      if (task.trail.length > MAX_TOOL_TRAIL_ENTRIES) task.trail.shift();
      this.runningTools[index]?.set(event.toolCallId, entry);
      this.touch(index);
      return true;
    }
    if (event.type === 'tool_execution_end') {
      const running = this.runningTools[index];
      const pending = running?.get(event.toolCallId);
      running?.delete(event.toolCallId);
      if (pending) pending.isError = event.isError === true;
      let active: ToolTrailEntry | undefined;
      if (running) for (const entry of running.values()) active = entry;
      const displayed = active ?? pending;
      task.toolRunning = active !== undefined;
      task.lastToolError = active ? undefined : event.isError === true;
      task.currentTool = displayed?.tool ?? event.toolName;
      task.currentToolInput = displayed?.input;
      this.touch(index);
      return true;
    }
    return false;
  }

  settle(index: number, status: ChildInteractionStatus, error?: string): void {
    const task = this.tasks[index];
    if (!task) return;
    task.outcome = status;
    task.phase = status === 'success' ? 'replied' : 'failed';
    task.error = error;
    task.toolRunning = false;
    task.settledAt = this.now();
    this.runningTools[index]?.clear();
    this.touch(index);
  }

  /** Unchanged tasks return the same object as the previous snapshot; treat results as read-only. */
  snapshot(): TaskProgress[] {
    return this.tasks.map((task, index) => (this.snapshots[index] ??= cloneTask(task)));
  }
}

/**
 * Reduces a child-chosen tool argument object to one short display string.
 *
 * Truncation happens here, at store time, so nothing over-long is ever persisted.
 * Sanitization is the renderer's job; this only bounds length.
 */
/** Frozen deep copy: shared between snapshots, so no consumer can corrupt later ones. */
function cloneTask(task: TaskProgress): TaskProgress {
  return Object.freeze({
    ...task,
    grantedSkills: task.grantedSkills ? Object.freeze([...task.grantedSkills]) : undefined,
    droppedSkills: task.droppedSkills ? Object.freeze([...task.droppedSkills]) : undefined,
    trail: Object.freeze(task.trail.map(entry => Object.freeze({ ...entry }))),
  }) as TaskProgress;
}

/** Input read for summarizing; bounds the regex pass on pathological arguments. */
const MAX_SUMMARY_SCAN_CHARS = 1024;

export function summarizeToolInput(args: unknown): string | undefined {
  const value = pickSummaryValue(args);
  if (value === undefined) return undefined;
  const flattened = (value.length > MAX_SUMMARY_SCAN_CHARS ? value.slice(0, MAX_SUMMARY_SCAN_CHARS) : value).replace(/\s+/g, ' ').trim();
  if (!flattened) return undefined;
  return flattened.length > MAX_TOOL_INPUT_CHARS ? `${flattened.slice(0, MAX_TOOL_INPUT_CHARS - 1)}…` : flattened;
}

const SUMMARY_KEYS = ['command', 'pattern', 'file_path', 'filePath', 'path', 'query', 'url', 'name', 'description'];

function pickSummaryValue(args: unknown): string | undefined {
  if (typeof args === 'string') return args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const record = args as Record<string, unknown>;
  for (const key of SUMMARY_KEYS) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  const firstString = Object.values(record).find((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  return firstString;
}
