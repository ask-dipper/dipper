// The routine commands (concept/routines.md): each person schedules prompts or skills in chat,
// and admins list, pause, and remove anyone's without reading their prompt, skill, or runs.
import { randomUUID } from "node:crypto";
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { RoutineRunResult, StartedRoutineRun } from "../routines/runner.ts";
import {
  RemovedRoutine,
  RoutineCreateInput,
  RoutineRun,
  RoutineRunStarted,
  RoutineUpdateInput,
  RoutineView,
  type Routine,
} from "../routines/schema.ts";
import type { RoutineStore, StoredRoutine } from "../routines/store.ts";
import {
  checkActiveLimit,
  lastSummaryOf,
  recordRoutineOutcome,
  resolveCreateConversation,
  validateContent,
  validateDelivery,
  validateFutureInstant,
  validateScheduleOrRunAt,
  viewOfRoutine,
} from "../routines/validate.ts";
import { parseCron, parseInstant } from "../schedule/cron.ts";
import { personOf } from "./person.ts";

const routinesOf = (context: Context): RoutineStore => kept(context.routines, "Routines are");

const OneRoutine = Type.Object({ id: Type.String() }, { additionalProperties: false });

const MAX_RUNS = 500;

async function found(context: Context, id: string): Promise<Routine> {
  const routine = await routinesOf(context).get(id);
  if (routine === undefined || !(routine.owner === personOf(context) || context.person.admin)) {
    throw new CommandError("not_found", `There is no routine ${id}.`);
  }
  return routine;
}

async function owned(context: Context, id: string, doing: string): Promise<Routine> {
  const routine = await found(context, id);
  if (routine.owner !== personOf(context)) {
    throw new CommandError("forbidden", `Only a routine's owner can ${doing}.`);
  }
  return routine;
}

function updatedInputs(
  existing: Routine,
  changes: {
    readonly skill?: string | null | undefined;
    readonly skillInputs?: Readonly<Record<string, string>> | undefined;
  },
): Readonly<Record<string, string>> | undefined {
  if (changes.skillInputs !== undefined) {
    return changes.skillInputs;
  }
  if (changes.skill === null) {
    return {};
  }
  if (changes.skill !== undefined && changes.skill !== existing.skill) {
    return {};
  }
  return existing.skillInputs;
}

function updatedTiming(
  existing: Routine,
  changes: Omit<RoutineUpdateInput, "id">,
  now: Date,
): { readonly schedule: string | null; readonly runAt: string | null } {
  if (existing.kind === "recurring") {
    if (changes.runAt !== undefined) {
      throw new CommandError("invalid_input", "A recurring routine uses schedule, not runAt.");
    }
    const schedule =
      changes.schedule === undefined ? existing.schedule : parseCron(changes.schedule).source;
    return { schedule, runAt: null };
  }
  if (changes.schedule !== undefined) {
    throw new CommandError("invalid_input", "A one-off routine uses runAt, not schedule.");
  }
  const runAt =
    changes.runAt === undefined ? existing.runAt : validateFutureInstant(changes.runAt, now);
  return { schedule: null, runAt };
}

async function applyUpdate(
  context: Context,
  existing: Routine,
  changes: Omit<RoutineUpdateInput, "id">,
): Promise<Routine> {
  if (existing.state === "completed") {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be changed.");
  }
  const now = context.now();
  const timing = updatedTiming(existing, changes, now);
  const delivery = validateDelivery(existing.kind, changes.delivery ?? existing.delivery);
  const content = await validateContent(context, {
    prompt: changes.prompt === undefined ? existing.prompt : changes.prompt,
    skill: changes.skill === undefined ? existing.skill : changes.skill,
    skillInputs: updatedInputs(existing, changes),
  });
  const { lastRun: _lastRun, spendUsd: _spend, ...stored } = existing;
  const next: StoredRoutine = {
    ...stored,
    name: (changes.name ?? existing.name).trim(),
    ...timing,
    ...content,
    delivery,
    updatedAt: now.toISOString(),
  };
  await routinesOf(context).update(next);
  return (await routinesOf(context).get(next.id)) ?? { ...next, lastRun: null, spendUsd: 0 };
}

async function setRoutineState(
  context: Context,
  existing: Routine,
  state: "active" | "paused",
): Promise<Routine> {
  const { lastRun: _lastRun, spendUsd: _spend, ...stored } = existing;
  const updated: StoredRoutine = {
    ...stored,
    state,
    pausedReason: null,
    updatedAt: context.now().toISOString(),
  };
  await routinesOf(context).update(updated);
  return (await routinesOf(context).get(updated.id)) ?? { ...updated, lastRun: null, spendUsd: 0 };
}

function runFailure(started: StartedRoutineRun, result: RoutineRunResult) {
  const error = result.error ?? started.error;
  if (started.status === "skipped") {
    const code = result.skipKind === "busy" ? "conflict" : "forbidden";
    return new CommandError(code, error ?? "The routine was skipped.");
  }
  const code = result.fatal === true ? "not_found" : "upstream";
  return new CommandError(code, error ?? "The routine couldn't start.");
}

export const routineList = defineCommand({
  name: "routine.list",
  description:
    "Lists your routines, or everyone's for an admin, each with its state, schedule, and newest run.",
  input: Type.Object(
    {
      everyone: Type.Optional(
        Type.Boolean({ description: "Every person's routines. Admins only." }),
      ),
      conversation: Type.Optional(
        Type.String({ minLength: 1, description: "Filter to routines targeting this chat ID." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(RoutineView),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ everyone = false, conversation }, context) => {
    if (everyone && !context.person.admin) {
      throw new CommandError("forbidden", "Only admins can list everyone's routines.");
    }
    if (everyone && conversation !== undefined) {
      throw new CommandError(
        "invalid_input",
        "Cannot combine everyone with a conversation filter.",
      );
    }
    const list = await routinesOf(context).list(
      everyone ? {} : { owner: personOf(context), conversation },
    );
    return { result: list.map((routine) => viewOfRoutine(context, routine)) };
  },
});

export const routineGet = defineCommand({
  name: "routine.get",
  description: "Reads one of your routines, or anyone's for an admin.",
  input: OneRoutine,
  output: RoutineView,
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ id }, context) => ({ result: viewOfRoutine(context, await found(context, id)) }),
});

export const routineCreate = defineCommand({
  name: "routine.create",
  description:
    "Creates a scheduled recurring or one-off routine for you from a prompt, a skill, or both.",
  input: RoutineCreateInput,
  output: RoutineView,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async (input, context) => {
    const store = routinesOf(context);
    const owner = personOf(context);
    await checkActiveLimit(store, owner);
    const now = context.now();
    const timing = validateScheduleOrRunAt(input, now);
    const delivery = validateDelivery(timing.kind, input.delivery);
    const content = await validateContent(context, input);
    const name = input.name.trim();
    const conversation = await resolveCreateConversation(context, {
      kind: timing.kind,
      name,
      conversation: input.conversation,
    });
    const at = now.toISOString();
    const routine: StoredRoutine = {
      id: randomUUID(),
      owner,
      name,
      ...timing,
      ...content,
      delivery,
      conversation,
      grants: [],
      state: "active",
      pausedReason: null,
      createdAt: at,
      updatedAt: at,
    };
    await store.create(routine);
    return { result: viewOfRoutine(context, { ...routine, lastRun: null, spendUsd: 0 }) };
  },
});

export const routineUpdate = defineCommand({
  name: "routine.update",
  description: "Changes one of your routines. Only the settings given change.",
  input: RoutineUpdateInput,
  output: RoutineView,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ id, ...changes }, context) => {
    const existing = await owned(context, id, "change it");
    return { result: viewOfRoutine(context, await applyUpdate(context, existing, changes)) };
  },
});

export const routinePause = defineCommand({
  name: "routine.pause",
  description:
    "Pauses one of your routines, or anyone's for an admin, keeping its history while stopping future runs.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ id }, context) => {
    const existing = await found(context, id);
    if (existing.state === "completed") {
      throw new CommandError("invalid_input", "A completed one-off routine cannot be paused.");
    }
    return { result: viewOfRoutine(context, await setRoutineState(context, existing, "paused")) };
  },
});

export const routineResume = defineCommand({
  name: "routine.resume",
  description: "Resumes one of your paused routines.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ id }, context) => {
    const existing = await owned(context, id, "turn it back on");
    if (existing.state === "completed") {
      throw new CommandError("invalid_input", "A completed one-off routine cannot be resumed.");
    }
    if (
      existing.kind === "one_off" &&
      (existing.runAt === null || parseInstant(existing.runAt).getTime() <= context.now().getTime())
    ) {
      throw new CommandError(
        "invalid_input",
        "Update runAt to a time in the future before resuming this one-off routine.",
      );
    }
    if (existing.state !== "active") {
      await checkActiveLimit(routinesOf(context), existing.owner);
    }
    return { result: viewOfRoutine(context, await setRoutineState(context, existing, "active")) };
  },
});

export const routineRemove = defineCommand({
  name: "routine.remove",
  description:
    "Removes one of your routines, or anyone's for an admin, keeping its conversation intact.",
  input: OneRoutine,
  output: RemovedRoutine,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ id }, context) => {
    await found(context, id);
    await routinesOf(context).remove(id);
    return { result: { id } };
  },
});

export const routineRun = defineCommand({
  name: "routine.run",
  description: "Starts an immediate run of one of your routines in its conversation.",
  input: OneRoutine,
  output: RoutineRunStarted,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ id }, context) => {
    const routine = await owned(context, id, "run it");
    if (routine.state === "completed") {
      throw new CommandError(
        "invalid_input",
        "A completed one-off routine cannot run again. Create a new routine instead.",
      );
    }
    const runner = kept(context.routineRunner, "Running a routine now is");
    const store = routinesOf(context);
    const at = context.now();
    const requestId = `routine:${routine.id}:manual:${at.toISOString()}`;
    const previousRun = await lastSummaryOf(store, routine);
    let target = routine;
    const started = await runner.start(routine, {
      requestId,
      at,
      previousRun,
      onSettled: async (result) =>
        recordRoutineOutcome(store, target, { at, requestId, result, runner }),
    });
    if (started.status !== "started" || started.conversation === null) {
      const result = await started.settled;
      await recordRoutineOutcome(store, routine, { at, requestId, result, runner });
      throw runFailure(started, result);
    }
    if (routine.conversation === null) {
      await store.setConversation(routine.id, started.conversation);
      target = { ...routine, conversation: started.conversation };
    }
    return {
      result: { id: routine.id, conversation: started.conversation, status: "started" as const },
    };
  },
});

export const routineRuns = defineCommand({
  name: "routine.runs",
  description:
    "Searches the run history and summaries of one of your routines, newest first, by keyword and date range.",
  input: Type.Object(
    {
      id: Type.String(),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_RUNS })),
      query: Type.Optional(Type.String({ minLength: 1 })),
      from: Type.Optional(Type.String({ minLength: 1 })),
      to: Type.Optional(Type.String({ minLength: 1 })),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(RoutineRun),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ id, limit = 100, query, from, to }, context) => {
    await owned(context, id, "read its runs");
    const fromIso = from === undefined ? undefined : parseInstant(from).toISOString();
    const toIso = to === undefined ? undefined : parseInstant(to).toISOString();
    if (fromIso !== undefined && toIso !== undefined && fromIso > toIso) {
      throw new CommandError("invalid_input", "from must be at or before to.");
    }
    return {
      result: await routinesOf(context).runs(id, { limit, query, from: fromIso, to: toIso }),
    };
  },
});

export const routineGrantRevoke = defineCommand({
  name: "routine.grant.revoke",
  description: "Revokes a saved permission grant from one of your routines.",
  input: Type.Object(
    {
      id: Type.String({ minLength: 1 }),
      grantId: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  output: RoutineView,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ id, grantId }, context) => {
    const existing = await owned(context, id, "revoke its permissions");
    if (!existing.grants.some((grant) => grant.id === grantId)) {
      throw new CommandError(
        "not_found",
        `There is no permission grant ${grantId} on routine ${id}.`,
      );
    }
    const { lastRun: _lastRun, spendUsd: _spend, ...stored } = existing;
    const next: StoredRoutine = {
      ...stored,
      grants: existing.grants.filter((grant) => grant.id !== grantId),
      updatedAt: context.now().toISOString(),
    };
    const store = routinesOf(context);
    await store.update(next);
    const updated = (await store.get(id)) ?? {
      ...next,
      lastRun: existing.lastRun,
      spendUsd: existing.spendUsd,
    };
    return { result: viewOfRoutine(context, updated) };
  },
});
