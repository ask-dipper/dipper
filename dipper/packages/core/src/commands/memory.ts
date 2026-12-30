// memory.list, memory.learn, memory.edit, memory.undo, memory.forget, memory.receipt,
// and memory.block.remove (#1154): private, correctable, forgettable personal preferences.
import Type from "typebox";
import { personOf } from "../access/person.ts";
import { workspaceActor } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { DocumentFields } from "../schema/document.ts";
import { Category, PreferenceValue } from "../memory/document.ts";
import { MemorySnapshot, PreferenceReceipt } from "../memory/store.ts";
import { NOTHING, strict } from "../strict.ts";
import { forgetSuggested } from "../inbox/repeated-work.ts";

const CHAT_WORK_TASKS = ["command:chat.call", "command:chat.allowed"] as const;

async function memoryContext(context: Context) {
  const store = required(context.memory, "Personal memory store is not available.");
  return { store, ...(await workspaceActor(context, "using personal memory")) };
}

/** What memory.learn did, which the chat shows as a receipt. */
export const MemoryLearned = Type.Object(
  {
    saved: Type.Boolean(),
    reason: Type.Optional(Type.Enum(["disabled", "blocked"])),
    receipt: Type.Optional(PreferenceReceipt),
  },
  strict,
);

export const memoryList = defineCommand({
  name: "memory.list",
  description:
    "Lists your own private personal preferences, whether learning is enabled, and any do-not-learn categories.",
  input: NOTHING,
  output: Type.Object(
    {
      enabled: Type.Boolean(),
      ...MemorySnapshot.properties,
    },
    strict,
  ),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async (_input, context) => {
    const { store, workspace, person } = await memoryContext(context);
    const [consent, snapshot] = await Promise.all([
      context.discovery?.consent(workspace, person),
      store.list(workspace, person),
    ]);
    return {
      result: {
        enabled: consent?.memoryEnabled === true,
        ...snapshot,
      },
    };
  },
});

export const memoryLearn = defineCommand({
  name: "memory.learn",
  description:
    "Saves a personal preference in the background. Does nothing while the person has memory off, or for a forgotten do-not-learn category unless explicitly requested.",
  input: Type.Object(
    {
      category: Category,
      value: PreferenceValue,
      ...DocumentFields,
      explicit: Type.Optional(Type.Boolean()),
    },
    strict,
  ),
  output: MemoryLearned,
  effects: "write",
  // It is the person's own, and a receipt under the reply shows each save (concept/business-context.md).
  unasked: true,
  mcp: false,
  role: "viewer",
  run: async ({ category, value, explicit, ...labels }, context) => {
    if (
      context.origin?.routine !== undefined ||
      context.activity?.trigger === "schedule" ||
      context.surface.name === "schedule"
    ) {
      throw new CommandError("forbidden", "A routine can't save personal preferences.");
    }
    const { store, workspace, person } = await memoryContext(context);
    const consent = await context.discovery?.consent(workspace, person);
    if (consent?.memoryEnabled !== true) {
      return { result: { saved: false, reason: "disabled" as const } };
    }
    const outcome = await store.save(
      workspace,
      person,
      category,
      value.trim(),
      context.now().toISOString(),
      { ...labels, explicit: explicit === true },
    );
    return { result: outcome };
  },
});

export const memoryEdit = defineCommand({
  name: "memory.edit",
  description:
    "Directly sets or corrects one of your own personal preferences. Because this is an explicit edit, it also lifts a do-not-learn block for that category.",
  input: Type.Object({ category: Category, value: PreferenceValue, ...DocumentFields }, strict),
  output: Type.Object({ receipt: PreferenceReceipt }, strict),
  effects: "write",
  // Chat changes a preference with memory.learn. This is the person's own edit on the page.
  agent: false,
  mcp: false,
  role: "viewer",
  run: async ({ category, value, ...labels }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    const outcome = await store.save(
      workspace,
      person,
      category,
      value.trim(),
      context.now().toISOString(),
      { ...labels, explicit: true },
    );
    if (!outcome.saved) {
      throw new Error("Explicit preference edit was unexpectedly blocked.");
    }
    return { result: { receipt: outcome.receipt } };
  },
});

/** A value can be as short as one letter. Match it as a whole stored string, only in the
 * person's finished chat work. A phrase in someone else's work isn't a copy to erase. */
async function clearCopies(context: Context, values: readonly string[]): Promise<void> {
  for (const value of values) {
    if (value.length > 0) {
      await context.work?.clearContaining({ value }, CHAT_WORK_TASKS, personOf(context));
    }
  }
}

export const memoryUndo = defineCommand({
  name: "memory.undo",
  description:
    "Reverses the latest change to a personal preference: removes a newly added preference or restores the previous value of an updated one.",
  input: Type.Object({ category: Category }, strict),
  output: Type.Object(
    {
      undone: Type.Boolean(),
      action: Type.Optional(Type.Enum(["removed", "restored"])),
      value: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    },
    strict,
  ),
  effects: "write",
  unasked: true,
  mcp: false,
  role: "viewer",
  run: async ({ category }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    // After Undo the store has no record of these words for a later Forget to look up.
    const { erasedValue, ...result } = await store.undo(
      workspace,
      person,
      category,
      context.now().toISOString(),
    );
    if (erasedValue !== undefined) {
      await clearCopies(context, [erasedValue]);
    }
    return { result };
  },
});

export const memoryForget = defineCommand({
  name: "memory.forget",
  description:
    "Erases a personal preference from current state, revisions, previews, receipts and stored work copies, keeping only a visible, removable do-not-learn setting for the category without the forgotten value.",
  input: Type.Object({ category: Category }, strict),
  output: Type.Object({ forgotten: Type.Literal(true), category: Type.String() }, strict),
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ category }, context) => {
    const { store, workspace, person, email } = await memoryContext(context);
    const outcome = await store.forget(workspace, person, category, context.now().toISOString());
    await forgetSuggested(context, { workspace, person, email }, category);
    // A canonical call may predate titles or already have been undone. Match its exact category
    // field as well, not the bare name or the topics it shares with other work.
    await context.work?.clearContaining(
      `"category":${JSON.stringify(category)}`,
      CHAT_WORK_TASKS,
      personOf(context),
    );
    await clearCopies(context, outcome.erasedValues);
    return { result: { forgotten: true as const, category } };
  },
});

export const memoryReceipt = defineCommand({
  name: "memory.receipt",
  description:
    "Reads the latest change to a personal preference, which is the one memory.undo takes back. Returns null once the preference is gone, so opening an old receipt cannot recover erased content.",
  input: Type.Object({ category: Category }, strict),
  output: Type.Object({ receipt: Type.Union([PreferenceReceipt, Type.Null()]) }, strict),
  effects: "read",
  agent: false,
  mcp: false,
  role: "viewer",
  run: async ({ category }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    const found = await store.receipt(workspace, person, category);
    return { result: { receipt: found ?? null } };
  },
});

export const memoryBlockRemove = defineCommand({
  name: "memory.block.remove",
  description: "Removes a visible do-not-learn setting for a personal preference category.",
  input: Type.Object({ category: Category }, strict),
  output: Type.Object({ removed: Type.Boolean() }, strict),
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ category }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    return { result: { removed: await store.unblock(workspace, person, category) } };
  },
});
