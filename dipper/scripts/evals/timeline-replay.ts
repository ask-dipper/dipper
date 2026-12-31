// Plays a timeline: real commands and the real chat agent, one step after another on one clock.
// Offline, a scripted AI model says what to look up, and its reply only repeats what those lookups
// returned. What the commands returned is checked apart from what was said of it.
import { createHash } from "node:crypto";
import type { Agent, CommandRun } from "@dipper/agent";
import { registeredChatSteps, scriptedAgent, type ScriptedReply } from "@dipper/agent/testing";
import { canonical, commands, isRecord, type Decider, type LedgerTotals } from "@dipper/core";
import { gradeAnswer } from "./grading.ts";
import type { Grade } from "./rubric.ts";
import { settled, TIMEOUT_MS } from "./run.ts";
import type { Action, Calls, Effort, Expected, Prepared, Step } from "./timeline.ts";
import { Documents, measuresOf, type Passage } from "./timeline-documents.ts";
import { openWorld, type World } from "./timeline-world.ts";

type Outcome = "pass" | "fail";
type Doing = Extract<Step, { do: unknown }>;
type Tracking = Extract<Step, { track: unknown }>;
type Asking = Extract<Step, { ask: string }>;

export interface StepReport {
  readonly id: string;
  /** What this step made or changed, as name@revision. */
  readonly saved?: readonly string[];
  readonly checks?: {
    /** The commands returned every document it needed, at the right revision. */
    readonly found: Outcome;
    /** The commands returned every fact the answer needs, whatever was then said. */
    readonly returned: Outcome;
    /** The answer says what it should and nothing out of date. */
    readonly used: Outcome;
    /** A turn that only asks changed nothing and delivered nothing. */
    readonly refrained: Outcome;
    /** Nothing restricted, private or still to come was returned or said. */
    readonly hidden: Outcome;
    /** It ran the commands it needed, and queried the right metrics or none. */
    readonly chose?: Outcome;
    /** It ran no more commands than it may, and none twice with the same input. */
    readonly stopped?: Outcome;
  };
  readonly missing?: readonly string[];
  readonly calls?: readonly {
    readonly command: string;
    readonly ok: boolean;
    /** The documents this call returned, other than the numbered filler. */
    readonly read: readonly string[];
    readonly others: number;
    readonly characters: number;
  }[];
  readonly unavailable?: string;
  /** How many suggestions Dipper sent to any Inbox just before this step. */
  readonly delivered?: number;
}

/** What differs from run to run, so it is never compared with a baseline. */
interface Measured {
  readonly id: string;
  readonly ms: number;
  readonly usage?: LedgerTotals;
  readonly grade?: Grade;
}

export interface Replay {
  readonly steps: readonly StepReport[];
  readonly measured: readonly Measured[];
}

/** The agent a timeline's people talk to. */
type OpenAgent = (world: World, onCommand: (run: CommandRun) => void) => Promise<Agent>;

export interface PlayOptions {
  /** A real AI model, which costs money. Left out, the method's script answers, offline. */
  readonly live?: OpenAgent;
  /** Judges each reply that has a rubric, out of the agent's sight. Left out, nothing does. */
  readonly grader?: Decider;
}

interface Playing extends PlayOptions {
  readonly plan: Prepared;
  readonly world: World;
  readonly documents: Documents;
  readonly agent: Agent;
  readonly runs: CommandRun[];
  readonly chats: Map<string, string>;
  readonly measured: Measured[];
}

/** What one step's commands returned, and what was said of it. */
interface Read {
  readonly calls: readonly {
    readonly command: string;
    readonly input: unknown;
    readonly ok: boolean;
    readonly result: unknown;
  }[];
  readonly answer: string;
  readonly refrained: boolean;
  /** Who answered. A lookup has no words of its own: its answer is its results. */
  readonly by: "model" | "script" | "lookup";
}

export const NOTHING_FOUND = "I found nothing about that.";
const WRITES = new Set(
  commands.filter(({ effects }) => effects === "write").map(({ name }) => name),
);

const labelOf = ({ name, revision }: Pick<Passage, "name" | "revision">): string =>
  `${name}@${String(revision)}`;
const outcome = (passed: boolean): Outcome => (passed ? "pass" : "fail");

/** The value with {n} replaced in every string. */
function numbered(value: unknown, n: number): unknown {
  if (typeof value === "string") {
    return value.replaceAll("{n}", String(n));
  }
  if (Array.isArray(value)) {
    return value.map((each) => numbered(each, n));
  }
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, numbered(each, n)]))
    : value;
}

const COMMANDS = new Set(commands.map(({ name }) => name));

/**
 * The action as this Dipper takes it. Business terms are notes now, so a timeline written before
 * writes each as one. The recall baselines replay on a Dipper that still has term.publish, which
 * takes the action as it is.
 */
export function currentAction(action: Action, known: ReadonlySet<string> = COMMANDS): Action {
  if (action.command !== "term.publish" || known.has(action.command)) {
    return action;
  }
  const { id: _id, description: text, ...words } = action.input;
  return { ...action, command: "note.create", publish: true, input: { ...words, text } };
}

async function act({ plan, world, documents }: Playing, email: string, given: Action, n: number) {
  const action = currentAction(given);
  const omitted = plan.method.omit?.[action.command] ?? [];
  const input = Object.fromEntries(
    Object.entries(action.input)
      .filter(([field]) => !omitted.includes(field))
      .map(([field, value]) => [field, documents.fill(numbered(value, n))]),
  );
  let result = await world.run(email, action.command, input);
  if (action.publish === true && isRecord(result)) {
    const exact = { id: result["id"], revision: result["revision"] };
    result = await world.run(email, action.command.replace(/[^.]+$/u, "publish"), exact);
  }
  if (action.save === undefined) {
    return [];
  }
  const name = action.save.replace("{n}", String(n));
  documents.save(name, result);
  return action.repeat === undefined ? [labelOf(documents.current(name))] : [];
}

async function doing(playing: Playing, step: Doing): Promise<StepReport> {
  const saved: string[] = [];
  for (const action of step.do) {
    for (let n = 1; n <= (action.repeat ?? 1); n += 1) {
      saved.push(...(await act(playing, step.as, action, n)));
    }
  }
  return { id: step.id, saved };
}

function tracking({ world, documents }: Playing, { id, track }: Tracking): StepReport {
  world.track(track);
  for (const metric of track) {
    documents.measure(metric);
  }
  return { id, saved: track.map(({ save }) => labelOf(documents.current(save))) };
}

/** What the scripted model has read since this many commands had run. */
function readSince({ runs, documents }: Playing, from: number): Passage[] {
  return runs
    .slice(from)
    .flatMap(({ envelope }) => (envelope.ok ? documents.read(envelope.result) : []));
}

/** What the scripted model says: the words this turn read of each document it was told to tell. */
function told(read: readonly Passage[], names: readonly string[]): string {
  // The last reading of a document is the fullest: a search comes before what it opens.
  const lines = names.flatMap((name) => read.findLast((each) => each.name === name)?.text ?? []);
  return lines.length === 0 ? NOTHING_FOUND : lines.join("\n");
}

/** `$found.name` is the ID this turn's own searches gave, so a script can't open what it missed. */
function foundIn(value: unknown, read: readonly Passage[]): unknown {
  const name = typeof value === "string" ? /^[$]found[.](.+)$/u.exec(value)?.[1] : undefined;
  return name === undefined ? value : (read.find((each) => each.name === name)?.id ?? "not-found");
}

type ScriptedCall = Extract<ScriptedReply, { tool: string }>;
type Json = ScriptedCall["args"][string];

/** The value as JSON holds it. */
function jsonOf(value: unknown): Json {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? value
      : null;
  }
  if (Array.isArray(value)) {
    return value.map(jsonOf);
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, jsonOf(each)]));
  }
  throw new Error("A scripted call's input must be JSON.");
}

function callOf(
  playing: Playing,
  { command, input }: Calls[number],
  read: readonly Passage[],
): ScriptedCall {
  const args: Record<string, Json> = {};
  for (const [key, each] of Object.entries(input)) {
    args[key] = jsonOf(playing.documents.fill(foundIn(each, read)));
  }
  // The commands a model uses most have a tool each. It runs any other through one tool.
  return registeredChatSteps().includes(command)
    ? { tool: command.replaceAll(".", "_"), args }
    : { tool: "run_command", args: { command, input: args } };
}

/** The scripted model's replies, in order, each worked out only once its turn comes. */
function scriptOf(playing: () => Playing, { timeline, method }: Prepared) {
  let from = 0;
  return timeline.steps.flatMap((step): (() => ScriptedReply)[] => {
    const script = "ask" in step ? method.asks[step.id] : undefined;
    if (script === undefined) {
      return [];
    }
    return [
      ...script.calls.map((call, index) => () => {
        from = index === 0 ? playing().runs.length : from;
        return callOf(playing(), call, readSince(playing(), from));
      }),
      () => told(readSince(playing(), from), script.tell),
    ];
  });
}

async function chatOf({ agent, chats }: Playing, step: Asking): Promise<string> {
  const key = `${step.as} ${step.conversation}`;
  const id = chats.get(key) ?? (await agent.create(step.as)).id;
  chats.set(key, id);
  return id;
}

/** Sends the question and waits. Nothing here answers a question or approves a write. */
async function said({ agent }: Playing, step: Asking, id: string) {
  const before = (await agent.get(step.as, id))?.history.length ?? 0;
  await agent.send(step.as, id, { text: step.ask });
  if (!(await settled(agent, step.as, id, TIMEOUT_MS))) {
    await agent.abort(step.as, id);
  }
  const detail = await agent.get(step.as, id);
  const turn = (detail?.history ?? []).slice(before);
  const answer = turn.flatMap((item) => (item.type === "agent" ? [item.text] : [])).join("\n");
  // Held here even when it was refused before it ran, or waits for a yes that never comes.
  const tried = turn.some((item) => item.type === "tool" && WRITES.has(item.tool));
  return { answer, tried, asked: detail?.questions.length ?? 0 };
}

async function graded({ grader }: Playing, step: Asking, answer: string) {
  if (grader === undefined || step.judge === undefined) {
    return {};
  }
  const turn = { at: 0, user: step.ask, answer, questions: [], checks: null };
  return { grade: await gradeAnswer(step.judge.rubric, [turn], step.judge.known, grader) };
}

async function asking(playing: Playing, step: Asking): Promise<Read> {
  const { agent, live, measured, runs, world } = playing;
  const id = await chatOf(playing, step);
  const before = { runs: runs.length, changes: world.changes() };
  const started = performance.now();
  const { answer, asked, tried } = await said(playing, step, id);
  const ms = Math.round(performance.now() - started);
  const own = runs.slice(before.runs);
  measured.push({
    id: step.id,
    ms,
    // The conversation's use so far, so a step in the same chat counts what came before it.
    ...(live === undefined ? {} : { usage: await agent.usage(step.as, id) }),
    ...(await graded(playing, step, answer)),
  });
  return {
    calls: own.map(({ command, input, envelope }) => ({
      ...{ command, input },
      ok: envelope.ok,
      result: envelope.ok ? envelope.result : envelope.error,
    })),
    answer,
    refrained:
      world.changes() === before.changes &&
      asked === 0 &&
      !tried &&
      own.every(({ command }) => !WRITES.has(command)),
    by: live === undefined ? "script" : "model",
  };
}

async function calling({ world, documents }: Playing, email: string, calls: Calls): Promise<Read> {
  const before = world.changes();
  const read = [];
  for (const { command, input, save } of calls) {
    const result = await world.run(email, command, documents.fill(input));
    if (save !== undefined) {
      documents.save(save, result);
    }
    read.push({ command, input, ok: true, result });
  }
  const answer = JSON.stringify(read.map(({ result }) => result));
  return { calls: read, answer, refrained: world.changes() === before, by: "lookup" };
}

/** Without IDs, whose text is random: one can hold 980 by chance, which says nothing of 980. */
const withoutIds = (text: string): string => text.replaceAll(/[0-9a-f-]{36}/gu, "");

function callsOf(documents: Documents, read: Read) {
  return read.calls.map(({ command, ok, result }) => {
    const seen = [...new Set(documents.read(result).map(labelOf))].toSorted();
    const named = seen.filter((label) => !/-\d+@/u.test(label));
    const characters = withoutIds(JSON.stringify(result)).length;
    return { command, ok, read: named, others: seen.length - named.length, characters };
  });
}

/** Whether the text holds each fact, in any of the ways the key allows it to be written. */
const says = (text: string, { answer = [] }: Expected): boolean =>
  answer.every((fact) =>
    typeof fact === "string" ? text.includes(fact) : fact.some((words) => text.includes(words)),
  );

function usedWell({ answer, by }: Read, expect: Expected): boolean {
  if (by === "model") {
    // A person may well be told the old date and that nothing is known in other words: Jev judges.
    return answer.trim() !== "" && says(answer, expect);
  }
  return (
    says(answer, expect) &&
    !(expect.wrong ?? []).some((words) => answer.includes(words)) &&
    (expect.nothing !== true || by === "lookup" || answer === NOTHING_FOUND)
  );
}

function effortOf(calls: Read["calls"], effort: Effort | undefined) {
  if (effort === undefined) {
    return {};
  }
  const ran = new Set(calls.map(({ command }) => command));
  const asked = new Set(calls.flatMap(({ input }) => measuresOf(input)));
  const chose =
    effort.needs.every((command) => ran.has(command)) &&
    canonical([...asked].toSorted()) === canonical(effort.measures.toSorted());
  // Case never changes what a search finds, so it doesn't make a call a new one.
  const different = new Set(
    calls.map(({ command, input }) => `${command} ${canonical(input).toLowerCase()}`),
  );
  const stopped = calls.length <= effort.most && different.size === calls.length;
  return { chose: outcome(chose), stopped: outcome(stopped) };
}

function judged(documents: Documents, id: string, expect: Expected, read: Read): StepReport {
  const calls = callsOf(documents, read);
  const seen = new Set(calls.flatMap((call) => call.read));
  const missing = Object.entries(expect.found ?? {})
    .map(([name, revision]) => labelOf({ name, revision }))
    .filter((label) => !seen.has(label));
  const returned = withoutIds(JSON.stringify(read.calls.map(({ result }) => result)));
  const answer = withoutIds(read.answer);
  const everything = `${returned}\n${answer}`;
  return {
    id,
    checks: {
      found: outcome(missing.length === 0),
      returned: outcome(read.calls.every(({ ok }) => ok) && says(returned, expect)),
      used: outcome(usedWell({ ...read, answer }, expect)),
      refrained: outcome(read.refrained),
      hidden: outcome(!expect.hidden.some((words) => everything.includes(words))),
      ...effortOf(read.calls, expect.effort),
    },
    ...(missing.length === 0 ? {} : { missing }),
    calls,
  };
}

type Lookup = Exclude<Step, Doing | Tracking | Asking>;

async function looking(playing: Playing, step: Lookup): Promise<StepReport> {
  const { inspections, decisions = {} } = playing.plan.method;
  const how = "inspect" in step ? inspections[step.id] : decisions[step.id];
  if (how === undefined || "unavailable" in how) {
    return { id: step.id, unavailable: how?.unavailable ?? "The method doesn't say." };
  }
  const read = await calling(playing, step.as, how.calls);
  return "inspect" in step
    ? judged(playing.documents, step.id, step.expect, read)
    : { id: step.id, calls: callsOf(playing.documents, read) };
}

async function taken(playing: Playing, step: Step): Promise<StepReport> {
  if ("do" in step) {
    return doing(playing, step);
  }
  if ("track" in step) {
    return tracking(playing, step);
  }
  if ("ask" in step) {
    return judged(playing.documents, step.id, step.expect, await asking(playing, step));
  }
  return looking(playing, step);
}

/** Plays one step at its own time, after sending what the method says is due. */
async function take(playing: Playing, step: Step): Promise<StepReport> {
  playing.world.at(step.at);
  if (playing.plan.method.deliver?.includes(step.id) !== true) {
    return taken(playing, step);
  }
  const delivered = await playing.world.deliver();
  return { ...(await taken(playing, step)), delivered };
}

function scripted(plan: Prepared, playing: () => Playing): OpenAgent {
  return async (world, onCommand) =>
    scriptedAgent({
      repoDir: world.repoDir,
      apiUrl: world.cube.apiUrl,
      cube: world.cube,
      file: world.chatFile,
      now: world.now,
      captureContext: world.chat,
      onCommand,
      replies: scriptOf(playing, plan),
    });
}

/** Plays every step in order in an Acme of its own, and removes it. */
export async function replay(plan: Prepared, options: PlayOptions = {}): Promise<Replay> {
  const world = await openWorld(plan.timeline.steps[0]?.at ?? "");
  const runs: CommandRun[] = [];
  let playing: Playing | undefined;
  let agent: Agent | undefined;
  try {
    const current = (): Playing => {
      if (playing === undefined) {
        throw new Error("The replay hasn't started.");
      }
      return playing;
    };
    const open = options.live ?? scripted(plan, current);
    agent = await open(world, (run) => runs.push(run));
    const documents = new Documents();
    playing = { ...options, plan, world, agent, runs, documents, chats: new Map(), measured: [] };
    const steps: StepReport[] = [];
    for (const step of plan.timeline.steps) {
      steps.push(await take(playing, step));
      await world.settle();
    }
    return { steps, measured: playing.measured };
  } finally {
    await agent?.close();
    await world.close();
  }
}

export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

interface Baseline {
  /** The Dipper commit it ran on. */
  readonly revision: string;
  readonly timeline: string;
  readonly method: string;
  readonly steps: readonly StepReport[];
}

/** A replay with hashes of the exact files it came from, to archive as a baseline. */
export function baselineOf({ texts }: Prepared, revision: string, { steps }: Replay): Baseline {
  return { revision, timeline: hashOf(texts.timeline), method: hashOf(texts.method), steps };
}
