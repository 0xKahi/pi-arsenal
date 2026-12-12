/**
 * Multiverse benchmark. Offline and deterministic: no network, no model calls, temp files only.
 *
 *   bun run scripts/bench-multiverse.ts [--runs N] [--scenario projection|streaming|ticks|resize] [--json] [--label text]
 *
 * Scenarios:
 *   projection  Modal-open flow for 25 child sessions on disk behind a long (450-entry) parent branch:
 *               open the modal (tab constructed, not activated) -> activate the tab -> first render ->
 *               navigation, resizes, idle repaints, re-activation, transcript open. Uses a lazy loader when the
 *               tab supports `onActivate`, otherwise builds snapshots eagerly at open (the pre-lazy behaviour).
 *   streaming   5 concurrent ChildRuntime.run() calls on a fake SDK session. Each child streams ~5k deltas over
 *               41 assistant responses (40 tool rounds + a final reply) with usage, `turn_end` events, a model
 *               context window, and a `getContextUsage()` that counts calls. Events feed SpawnProgress, live
 *               context updates (when supported), and a SpawnResultComponent that renders on every change.
 *   ticks       Steady-state spinner ticks at a fixed width. The component's real `setInterval` callback is
 *               captured and fired synchronously against a fake clock (+80ms per tick); every tick renders and
 *               the benchmark verifies that the output actually changes (spinner frame and elapsed text).
 *   resize      Same tick driver, but the width changes every 25 ticks; resize renders are timed separately
 *               from steady ticks.
 *
 * Only public module APIs are used and newer features are feature-detected (`onActivate`, `updateContext`,
 * `onContextUsage`), so the same script runs on the pre-change baseline commit and on the changed code.
 * Workload differences caused by missing features are reported under `features`.
 * Not part of `bun test`. Heap numbers need `Bun.gc`, which `bun run` provides.
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import type { Api, Model } from '@earendil-works/pi-ai';
import type { AgentSessionEvent, createAgentSession, SessionEntry, SessionManager, Skill, Theme } from '@earendil-works/pi-coding-agent';
import { SessionManager as SessionManagerImpl } from '@earendil-works/pi-coding-agent';
import type { SubagentDefinition } from '../src/extensions/multiverse/agents/subagent-definition.ts';
import { buildChildSessionSnapshots } from '../src/extensions/multiverse/child-sessions/child-session-projection.ts';
import { ChildSessionsTab } from '../src/extensions/multiverse/modal/child-sessions-tab.ts';
import { ChildRuntime } from '../src/extensions/multiverse/runtime/child-runtime.ts';
import { SpawnProgress } from '../src/extensions/multiverse/tools/spawn/spawn-progress.ts';
import {
  buildSpawnRows,
  SpawnResultComponent,
  type SpawnTaskRow,
  type SpawnTheme,
} from '../src/extensions/multiverse/tools/spawn/spawn-result.component.ts';

// --- cli ------------------------------------------------------------------

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};
const RUNS = Math.max(1, Number(option('runs') ?? 5));
const ONLY = option('scenario');
const AS_JSON = flag('json');
const LABEL = option('label');

const SESSIONS = 25;
const ACTIVE_SESSIONS = 20; // the other 5 are only referenced at the very start of the parent branch
const ENTRIES_PER_SESSION = 60;
const SPAWN_ROUNDS = 150;
const CHILDREN = 5;
const ROUNDS = 41; // 40 tool rounds + 1 final reply per child
const DELTAS_PER_ROUND = 122; // ~5k deltas per child
const CONTEXT_WINDOW = 200_000;
const TICKS = 2000;
const TICK_MS = 80;
const TICK_ROWS = 10;
const RESIZE_EVERY = 25;
const RESIZE_WIDTHS = [120, 100, 80, 140, 120];

// --- feature detection (keeps the script runnable on the baseline commit) --

const features = {
  lazyTab: typeof (ChildSessionsTab.prototype as { onActivate?: unknown }).onActivate === 'function',
  liveContext: typeof (SpawnProgress.prototype as { updateContext?: unknown }).updateContext === 'function',
};

// --- helpers --------------------------------------------------------------

const gc = () => {
  (globalThis as { Bun?: { gc: (sync: boolean) => void } }).Bun?.gc(true);
};
const heap = () => process.memoryUsage().heapUsed;
const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 100) / 100;
const ms = (value: number) => Math.round(value * 100) / 100;

type Metrics = Record<string, number>;
interface Stat {
  median: number;
  min: number;
  max: number;
}

function stat(values: number[]): Stat {
  const sorted = [...values].sort((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)] ?? 0, min: sorted[0] ?? 0, max: sorted[sorted.length - 1] ?? 0 };
}

const theme = { fg: (tone: string, text: string) => `<${tone}>${text}</${tone}>`, bold: (text: string) => `<b>${text}</b>` };
const spawnTheme = theme as unknown as SpawnTheme;
const uiTheme = theme as unknown as Theme;

/** Deterministic PRNG so every run builds identical content. */
function rng(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const usage = (input: number, output: number, totalTokens = input * 3 + output + 10) => ({
  input,
  output,
  cacheRead: input * 2,
  cacheWrite: 10,
  totalTokens,
  cost: { input: 0.001, output: 0.002, cacheRead: 0.0005, cacheWrite: 0.0001, total: 0.0036 },
});

const assistantMessage = (text: string, extra: { totalTokens?: number; stopReason?: string } = {}) => ({
  role: 'assistant' as const,
  api: 'anthropic-messages',
  provider: 'anthropic',
  model: 'bench-model',
  content: [{ type: 'text' as const, text }],
  usage: usage(1000, 200, extra.totalTokens),
  stopReason: extra.stopReason ?? 'stop',
  timestamp: 0,
});

/**
 * Captures the component's real `setInterval` callbacks and replaces the clock, so spinner ticks run
 * synchronously and deterministically. Always call `restore()` (use try/finally).
 */
function installTimerHarness(options: { fakeClock: boolean }) {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const realNow = Date.now;
  const callbacks = new Map<object, () => void>();
  const clock = { now: 1_700_000_000_000 };
  let created = 0;
  let fired = 0;
  globalThis.setInterval = ((callback: () => void) => {
    const handle = { unref: () => handle, ref: () => handle };
    callbacks.set(handle, callback);
    created += 1;
    return handle;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = ((handle: object) => {
    if (!callbacks.delete(handle)) realClearInterval(handle as never);
  }) as typeof clearInterval;
  if (options.fakeClock) Date.now = () => clock.now;
  return {
    clock,
    get created() {
      return created;
    },
    get fired() {
      return fired;
    },
    get active() {
      return callbacks.size;
    },
    /** Runs every live interval callback once, as one timer period elapsing. */
    fire() {
      for (const callback of [...callbacks.values()]) {
        fired += 1;
        callback();
      }
    },
    restore() {
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
      Date.now = realNow;
    },
  };
}

// --- scenario 1: modal open -> lazy tab activation ---------------------------

function buildProjectionFixture(dir: string) {
  const random = rng(1);
  const files: string[] = [];
  const checkpoints: string[][] = [];
  for (let s = 0; s < SESSIONS; s++) {
    const file = join(dir, `child-${s}.jsonl`);
    const lines = [JSON.stringify({ type: 'session', version: 3, id: `session-${s}`, timestamp: '2026-06-01T12:00:00.000Z', cwd: dir })];
    const ids: string[] = [];
    let parent: string | null = null;
    for (let e = 0; e < ENTRIES_PER_SESSION; e++) {
      const id = `s${s}e${e}`;
      const timestamp = new Date(Date.UTC(2026, 5, 1, 12, 0, e)).toISOString();
      const kind = e % 3;
      const message =
        kind === 0
          ? { role: 'user', content: `prompt ${e} ${'x'.repeat(Math.floor(random() * 200))}`, timestamp: 0 }
          : kind === 1
            ? assistantMessage(`answer ${e} ${'y'.repeat(Math.floor(random() * 400))}`)
            : {
                role: 'toolResult',
                toolCallId: `call-${e}`,
                toolName: 'read',
                content: [{ type: 'text', text: 'z'.repeat(Math.floor(random() * 600)) }],
                isError: false,
                timestamp: 0,
              };
      lines.push(JSON.stringify({ type: 'message', id, parentId: parent, timestamp, message }));
      ids.push(id);
      parent = id;
    }
    writeFileSync(file, `${lines.join('\n')}\n`);
    files.push(file);
    checkpoints.push(ids);
  }

  const interaction = (round: number, s: number) => ({
    version: 1,
    interactionId: `mv-${round}-${s}`,
    taskIndex: s,
    agent: ['fixer', 'explorer', 'oracle'][s % 3],
    status: 'success',
    childSessionId: `child-${s}`,
    childSessionFile: files[s],
    checkpointBefore: null,
    checkpointAfter: checkpoints[s]?.[10 + (round % 40)] ?? null,
    body: '',
    grantedSkills: s % 4 === 0 ? ['bench-skill'] : undefined,
    telemetry: { model: 'anthropic/bench-model', durationMs: 5, requests: 1, tokensInput: 10, tokensOutput: 5, cost: 0.01 },
  });

  // A realistic long branch: every spawn result is surrounded by conversation, five children appear only in
  // the first rounds (so a per-child backwards scan must walk the whole branch), the rest keep reappearing.
  const entries: SessionEntry[] = [];
  let parentId: string | null = null;
  const push = (id: string, message: unknown) => {
    entries.push({ type: 'message', id, parentId, timestamp: '2026-06-01T12:00:00.000Z', message } as unknown as SessionEntry);
    parentId = id;
  };
  for (let round = 0; round < SPAWN_ROUNDS; round++) {
    push(`user-${round}`, { role: 'user', content: `step ${round}`, timestamp: 0 });
    push(`assistant-${round}`, assistantMessage(`working on step ${round}`));
    const children =
      round < 3 ? Array.from({ length: SESSIONS }, (_, s) => s) : Array.from({ length: 4 }, (_, k) => (round * 4 + k) % ACTIVE_SESSIONS);
    push(`spawn-${round}`, {
      role: 'toolResult',
      toolCallId: `call-${round}`,
      toolName: 'spawn',
      content: [],
      isError: false,
      timestamp: 0,
      details: { kind: 'spawn', version: 1, interactions: children.map(s => interaction(round, s)) },
    });
  }
  return entries;
}

function runProjection(): Metrics {
  const dir = mkdtempSync(join(tmpdir(), 'bench-multiverse-'));
  try {
    const entries = buildProjectionFixture(dir);
    let reads = 0;
    let entriesParsed = 0;
    // Mirrors the production default reader (read-only JSONL parse) while counting work.
    const readEntries = (file: string) => {
      reads++;
      const parsed = readFileSync(file, 'utf8')
        .split('\n')
        .filter(line => line.trim())
        .map(line => JSON.parse(line));
      entriesParsed += parsed.length;
      return parsed;
    };
    const build = () => buildChildSessionSnapshots(entries, { readEntries, findContextWindow: () => 200_000 });

    gc();
    const heapBefore = heap();

    // Modal open: the tab exists but is not the active tab. Lazy tabs defer snapshot work, eager ones do it now.
    const tOpen = performance.now();
    const tab = features.lazyTab
      ? new (ChildSessionsTab as unknown as new (theme: Theme, source: () => unknown) => ChildSessionsTab)(uiTheme, build)
      : new ChildSessionsTab(uiTheme, build());
    tab.attach({ pushLayer: () => {}, popLayer: () => {} });
    const openMs = performance.now() - tOpen;
    const readsAtOpen = reads;

    // The user switches to the Child Sessions tab: activation + first render.
    const tActivate = performance.now();
    (tab as { onActivate?: () => void }).onActivate?.();
    const activateMs = performance.now() - tActivate;
    let renders = 0;
    let renderedLines = 0;
    const render = (width: number, height: number | undefined) => {
      renders++;
      renderedLines += tab.render(width, height).length;
    };
    const tFirst = performance.now();
    render(120, 30);
    const firstRenderMs = performance.now() - tFirst;
    const openToFirstRenderMs = openMs + activateMs + firstRenderMs;
    const readsAfterActivate = reads;
    if (readsAfterActivate < SESSIONS) throw new Error(`expected ${SESSIONS} child reads after activation, saw ${readsAfterActivate}`);

    const tInteract = performance.now();
    for (let i = 0; i < SESSIONS; i++) {
      tab.handleNavigation('step-forward');
      render(120, 30);
    }
    for (const width of [60, 200, 120]) render(width, 30);
    for (let i = 0; i < 20; i++) render(120, 30); // idle repaints with no state change
    // Switch away and back: must not load anything again.
    (tab as { onActivate?: () => void }).onActivate?.();
    render(120, 30);
    tab.handleNavigation('first');
    tab.handleNavigation('confirm'); // opens the first row's transcript (pushLayer is a stub)
    const interactMs = performance.now() - tInteract;
    if (reads !== readsAfterActivate) throw new Error(`re-activation reloaded child sessions (${reads - readsAfterActivate} reads)`);

    gc();
    return {
      modalOpenMs: ms(openMs),
      activateMs: ms(activateMs),
      firstRenderMs: ms(firstRenderMs),
      openToFirstRenderMs: ms(openToFirstRenderMs),
      interactionMs: ms(interactMs),
      totalMs: ms(openToFirstRenderMs + interactMs),
      fileReadsAtOpen: readsAtOpen,
      fileReadsTotal: reads,
      entriesParsed,
      tabRenders: renders,
      renderedLines,
      heapRetainedMb: mb(heap() - heapBefore),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- scenario 2: concurrent streaming children ------------------------------

const definition: SubagentDefinition = {
  name: 'fixer',
  tools: ['read'],
  skills: [],
  metadata: [],
  prompt: 'bench child',
  filePath: '/tmp/fixer.md',
};

const nextTick = () => new Promise<void>(resolve => setImmediate(resolve));

async function runStreaming(): Promise<Metrics> {
  // Spinner intervals are captured (never fired) so no real timer outlives the scenario.
  const harness = installTimerHarness({ fakeClock: false });
  try {
    const sessionManagers: SessionManager[] = Array.from({ length: CHILDREN }, () => SessionManagerImpl.inMemory('/tmp/bench'));
    const progress = new SpawnProgress(
      Array.from({ length: CHILDREN }, (_, i) => ({ label: `child ${i}`, agent: 'fixer', action: 'create' as const })),
    );
    const component = new SpawnResultComponent(spawnTheme, () => {});
    const taskArgs = Array.from({ length: CHILDREN }, (_, i) => ({ action: 'create' as const, agent: 'fixer', task: `task ${i}` }));
    let publishes = 0;
    let renders = 0;
    let renderMs = 0;
    let peak = 0;
    let eventsSeen = 0;
    let contextUpdates = 0;
    let contextReads = 0;

    const publish = () => {
      publishes++;
      const t = performance.now();
      const rows: SpawnTaskRow[] = buildSpawnRows({
        args: { tasks: taskArgs } as never,
        details: { kind: 'spawn', version: 1, interactions: [], progress: progress.snapshot() } as never,
      });
      component.update({ rows, expanded: false, live: true });
      component.render(120);
      renders++;
      renderMs += performance.now() - t;
    };
    const sample = () => {
      const used = heap();
      if (used > peak) peak = used;
    };

    const runtimes = Array.from({ length: CHILDREN }, (_, child) => {
      let currentTokens = 0;
      const runtime = new ChildRuntime({
        agentDir: '/tmp/agent',
        createResourceLoader: () => ({ reload: async () => {} }) as never,
        createSession: (async () => {
          const listeners: Array<(event: AgentSessionEvent) => void> = [];
          const emit = (event: unknown) => {
            for (const listener of listeners) listener(event as AgentSessionEvent);
          };
          return {
            session: {
              subscribe(listener: (event: AgentSessionEvent) => void) {
                listeners.push(listener);
                return () => listeners.splice(listeners.indexOf(listener), 1);
              },
              prompt: async () => {
                emit({ type: 'agent_start' });
                emit({ type: 'turn_start' });
                let last = assistantMessage('');
                for (let round = 0; round < ROUNDS; round++) {
                  const isFinal = round === ROUNDS - 1;
                  emit({ type: 'message_start', message: assistantMessage('') });
                  let text = '';
                  for (let d = 0; d < DELTAS_PER_ROUND; d++) {
                    const delta = `token${d % 97} `;
                    text += delta;
                    emit({
                      type: 'message_update',
                      message: assistantMessage(text),
                      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta, partial: assistantMessage(text) },
                    });
                    if (d % 61 === 0) {
                      sample();
                      await nextTick(); // interleave the five children like real streams
                    }
                  }
                  currentTokens = 4_000 + round * 1_100;
                  last = assistantMessage(text, { totalTokens: currentTokens, stopReason: isFinal ? 'stop' : 'toolUse' });
                  emit({ type: 'message_end', message: last });
                  if (!isFinal) {
                    const toolCallId = `c${child}-${round}`;
                    emit({ type: 'tool_execution_start', toolCallId, toolName: 'read', args: { path: `/src/file-${round}.ts` } });
                    emit({ type: 'tool_execution_end', toolCallId, toolName: 'read', result: { content: [] }, isError: false });
                    emit({
                      type: 'message_end',
                      message: { role: 'toolResult', toolCallId, toolName: 'read', content: [], isError: false, timestamp: 0 },
                    });
                  }
                  emit({ type: 'turn_end', message: last, toolResults: [] });
                }
                emit({ type: 'agent_end', messages: [last] });
              },
              abort: async () => {},
              getContextUsage: () => {
                contextReads += 1;
                return {
                  tokens: currentTokens > 0 ? currentTokens : null,
                  contextWindow: CONTEXT_WINDOW,
                  percent: (currentTokens / CONTEXT_WINDOW) * 100,
                };
              },
              dispose: () => {},
            } as never,
            extensionsResult: {},
          } as unknown as Awaited<ReturnType<typeof createAgentSession>>;
        }) as typeof createAgentSession,
      });
      return () =>
        runtime.run({
          cwd: '/tmp/bench',
          definition,
          grantedSkills: [] as Skill[],
          sessionManager: sessionManagers[child] as SessionManager,
          model: { provider: 'anthropic', id: 'bench-model', contextWindow: CONTEXT_WINDOW } as Model<Api>,
          thinkingLevel: 'medium',
          prompt: 'bench',
          onEvent: (event: AgentSessionEvent) => {
            eventsSeen++;
            if (progress.observe(child, event)) publish();
          },
          // Ignored by runtimes without live context; counted and published when supported.
          onContextUsage: (usage: { contextTokens?: number | null; contextWindow?: number }) => {
            contextUpdates++;
            const update = (progress as unknown as { updateContext?: (index: number, usage: unknown) => boolean }).updateContext;
            if (update?.call(progress, child, usage)) publish();
          },
        } as never);
    });

    gc();
    const heapBefore = heap();
    peak = heapBefore;
    for (let i = 0; i < CHILDREN; i++) {
      progress.start(i);
      progress.resolveModel(i, 'anthropic/bench-model', 'medium');
    }
    publish();
    publishes = 0;
    renders = 0;
    renderMs = 0;

    const t0 = performance.now();
    const outcomes = await Promise.all(runtimes.map(run => run()));
    const wallMs = performance.now() - t0;
    sample();
    outcomes.forEach((outcome, i) => {
      progress.settle(i, outcome.status);
    });
    component.dispose();
    const failures = outcomes.filter(outcome => outcome.status !== 'success').length;
    if (failures) throw new Error(`${failures} fake children failed: ${outcomes[0]?.error}`);
    const settledContext = outcomes.filter(outcome => (outcome.telemetry.contextWindow ?? 0) > 0).length;

    const telemetryRequests = outcomes.reduce((sum, outcome) => sum + outcome.telemetry.requests, 0);
    if (telemetryRequests !== CHILDREN * ROUNDS) throw new Error(`expected ${CHILDREN * ROUNDS} requests, saw ${telemetryRequests}`);
    gc();
    return {
      wallMs: ms(wallMs),
      peakHeapDeltaMb: mb(peak - heapBefore),
      heapRetainedMb: mb(heap() - heapBefore),
      eventsTotal: eventsSeen,
      publishes,
      componentRenders: renders,
      renderMs: ms(renderMs),
      contextUpdates,
      contextReads,
      settledWithContext: settledContext,
      telemetryRequests,
      spinnerIntervalsCreated: harness.created,
    };
  } finally {
    harness.restore();
  }
}

// --- scenarios 3 and 4: spinner ticks and resize ---------------------------

function tickFixture(clock: () => number) {
  const tasks = Array.from({ length: TICK_ROWS }, (_, i) => ({ label: `row ${i}`, agent: i % 2 ? 'explorer' : 'fixer', action: 'create' as const }));
  const progress = new SpawnProgress(tasks, clock);
  const toolEvent = (index: number) =>
    ({
      type: 'tool_execution_start',
      toolCallId: `t${index}`,
      toolName: 'bash',
      args: { command: `ls -la /src/${index}` },
    }) as unknown as AgentSessionEvent;
  // Rows 0-7 run a tool (live spinner), row 8 replied, row 9 still queued.
  for (let i = 0; i < TICK_ROWS - 1; i++) {
    progress.start(i);
    progress.resolveModel(i, 'anthropic/bench-model', 'high');
    if (i % 3 === 0) progress.resolveSkills(i, ['skill-a', 'skill-b']);
    (progress as unknown as { updateContext?: (index: number, usage: unknown) => boolean }).updateContext?.(i, {
      contextTokens: 20_000 + i * 9_000,
      contextWindow: CONTEXT_WINDOW,
    });
    if (i < 8) progress.observe(i, toolEvent(i));
  }
  progress.settle(8, 'success');
  const details = { kind: 'spawn', version: 1, interactions: [], progress: progress.snapshot() } as never;
  const args = { tasks: tasks.map((task, i) => ({ action: 'create', agent: task.agent, task: `do work ${i}` })) } as never;
  return { details, args };
}

interface TickRun {
  totalMs: number;
  p95: number;
  lines: number;
  heapPeak: number;
  frameChanges: number;
  requestRenders: number;
  timerFires: number;
  intervals: number;
  steadyMs: number;
  steadyCount: number;
  resizeMs: number;
  resizeCount: number;
}

/** Drives real spinner ticks: fire the captured interval, advance the fake clock, render. */
function driveTicks(options: { expanded: boolean; widthAt: (tick: number) => number }): TickRun {
  const harness = installTimerHarness({ fakeClock: true });
  try {
    const { clock } = harness;
    const { details, args } = tickFixture(() => clock.now);
    let requestRenders = 0;
    const component = new SpawnResultComponent(
      spawnTheme,
      () => void requestRenders++,
      () => clock.now,
    );
    const rows = buildSpawnRows({ args, details, now: clock.now });
    // `live: true` owns the spinner interval (the default). The baseline commit ignores the field and always runs it.
    component.update({ rows, expanded: options.expanded, live: true });
    if (harness.created !== 1) throw new Error(`expected exactly one spinner interval, saw ${harness.created}`);
    let previous = component.render(options.widthAt(0)).join('\n'); // warm
    const durations: number[] = [];
    let lines = 0;
    let frameChanges = 0;
    let steadyMs = 0;
    let steadyCount = 0;
    let resizeMs = 0;
    let resizeCount = 0;
    let lastWidth = options.widthAt(0);
    gc();
    const before = heap();
    let peak = before;
    for (let tick = 1; tick <= TICKS; tick++) {
      clock.now += TICK_MS;
      harness.fire(); // the component's own timer callback: advances its tick and requests a render
      const width = options.widthAt(tick);
      const t = performance.now();
      const output = component.render(width);
      const elapsed = performance.now() - t;
      durations.push(elapsed);
      if (width !== lastWidth) {
        resizeMs += elapsed;
        resizeCount += 1;
        lastWidth = width;
      } else {
        steadyMs += elapsed;
        steadyCount += 1;
      }
      lines += output.length;
      const joined = output.join('\n');
      if (joined !== previous) frameChanges += 1;
      previous = joined;
      if (tick % 100 === 0) peak = Math.max(peak, heap());
    }
    component.dispose();
    if (harness.active !== 0) throw new Error('spinner interval leaked after dispose');
    // Resize scenarios legitimately repeat identical frames only across width changes; steady ticks must move.
    if (frameChanges < TICKS * 0.9) throw new Error(`spinner/elapsed output changed on only ${frameChanges}/${TICKS} ticks`);
    const sorted = [...durations].sort((a, b) => a - b);
    return {
      totalMs: durations.reduce((sum, value) => sum + value, 0),
      p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      lines,
      heapPeak: peak - before,
      frameChanges,
      requestRenders,
      timerFires: harness.fired,
      intervals: harness.created,
      steadyMs,
      steadyCount,
      resizeMs,
      resizeCount,
    };
  } finally {
    harness.restore();
  }
}

function runTicks(): Metrics {
  const fixed = () => 120;
  const collapsed = driveTicks({ expanded: false, widthAt: fixed });
  const expanded = driveTicks({ expanded: true, widthAt: fixed });
  return {
    ticks: TICKS,
    rows: TICK_ROWS,
    tickMs: TICK_MS,
    collapsedTotalMs: ms(collapsed.totalMs),
    collapsedP95Ms: ms(collapsed.p95),
    expandedTotalMs: ms(expanded.totalMs),
    expandedP95Ms: ms(expanded.p95),
    linesPerCollapsedTick: Math.round(collapsed.lines / TICKS),
    linesPerExpandedTick: Math.round(expanded.lines / TICKS),
    framesChangedCollapsed: collapsed.frameChanges,
    framesChangedExpanded: expanded.frameChanges,
    timerFires: collapsed.timerFires + expanded.timerFires,
    requestRenders: collapsed.requestRenders + expanded.requestRenders,
    intervalsCreated: collapsed.intervals + expanded.intervals,
    peakHeapDeltaMb: mb(Math.max(collapsed.heapPeak, expanded.heapPeak)),
  };
}

function runResize(): Metrics {
  const widthAt = (tick: number) => RESIZE_WIDTHS[Math.floor(tick / RESIZE_EVERY) % RESIZE_WIDTHS.length] as number;
  const collapsed = driveTicks({ expanded: false, widthAt });
  const expanded = driveTicks({ expanded: true, widthAt });
  /** Average per render, in microseconds. */
  const avg = (total: number, count: number) => (count > 0 ? ms((total / count) * 1000) : 0);
  return {
    ticks: TICKS,
    resizeEvery: RESIZE_EVERY,
    resizes: collapsed.resizeCount,
    collapsedTotalMs: ms(collapsed.totalMs),
    collapsedSteadyAvgUs: avg(collapsed.steadyMs, collapsed.steadyCount),
    collapsedResizeAvgUs: avg(collapsed.resizeMs, collapsed.resizeCount),
    expandedTotalMs: ms(expanded.totalMs),
    expandedSteadyAvgUs: avg(expanded.steadyMs, expanded.steadyCount),
    expandedResizeAvgUs: avg(expanded.resizeMs, expanded.resizeCount),
    framesChangedCollapsed: collapsed.frameChanges,
    framesChangedExpanded: expanded.frameChanges,
  };
}

// --- driver ---------------------------------------------------------------

const scenarios: Array<{ name: string; run: () => Metrics | Promise<Metrics> }> = [
  { name: 'projection', run: runProjection },
  { name: 'streaming', run: runStreaming },
  { name: 'ticks', run: runTicks },
  { name: 'resize', run: runResize },
];

function git(command: string): string | undefined {
  try {
    return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

async function main() {
  const selected = scenarios.filter(scenario => !ONLY || scenario.name === ONLY);
  if (selected.length === 0) throw new Error(`Unknown scenario "${ONLY}"`);
  const cpu = cpus();
  const status = git('git status --porcelain -- src');
  const environment = {
    command: `bun run scripts/bench-multiverse.ts ${argv.join(' ')}`.trim(),
    machine: `${cpu[0]?.model ?? 'unknown cpu'} x${cpu.length}, ${Math.round(totalmem() / 1024 ** 3)} GB RAM, ${platform()}/${arch()}`,
    runtime: `bun ${(globalThis as { Bun?: { version: string } }).Bun?.version ?? process.version}`,
    commit: LABEL ?? git('git rev-parse --short HEAD') ?? 'unknown',
    dirty: status === undefined ? 'unknown' : status !== '',
    runs: RUNS,
    features,
  };

  const results: Record<string, Record<string, Stat> | { error: string }> = {};
  for (const scenario of selected) {
    try {
      await scenario.run(); // warm-up, discarded
      const samples: Metrics[] = [];
      for (let run = 0; run < RUNS; run++) samples.push(await scenario.run());
      const summary: Record<string, Stat> = {};
      for (const key of Object.keys(samples[0] ?? {})) summary[key] = stat(samples.map(sample => sample[key] ?? 0));
      results[scenario.name] = summary;
    } catch (error) {
      // One failing scenario (for example an API missing on an old commit) must not hide the others.
      results[scenario.name] = { error: error instanceof Error ? error.message : String(error) };
    }
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ environment, results }, null, 2));
    return;
  }
  console.log(`command: ${environment.command}`);
  console.log(`machine: ${environment.machine}`);
  console.log(
    `runtime: ${environment.runtime}  commit: ${environment.commit}${environment.dirty === true ? ' (src dirty)' : ''}  runs: ${RUNS} (+1 warm-up)`,
  );
  console.log(
    `features: ${Object.entries(features)
      .map(([key, value]) => `${key}=${value}`)
      .join(' ')}`,
  );
  for (const [name, metrics] of Object.entries(results)) {
    if ('error' in metrics && typeof metrics.error === 'string') {
      console.log(`\n[${name}]  FAILED: ${metrics.error}`);
      continue;
    }
    console.log(`\n[${name}]  median (min..max)`);
    for (const [key, value] of Object.entries(metrics as Record<string, Stat>))
      console.log(`  ${key.padEnd(28)} ${value.median}  (${value.min}..${value.max})`);
  }
  if (Object.values(results).some(result => 'error' in result)) process.exitCode = 1;
}

await main();
