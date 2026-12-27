// memory.list, memory.learn, memory.edit, memory.undo, memory.forget, memory.receipt,
// and memory.block.remove (#1154): private, correctable, forgettable personal preferences.
import Type from "typebox";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { required } from "../errors.ts";
import { MemorySnapshot, PreferenceReceipt, type MemoryStore } from "../memory/store.ts";
import { NOTHING, strict } from "../strict.ts";

const Category = Type.String({ minLength: 1, maxLength: 80, pattern: "^[a-z0-9][a-z0-9._-]*$" });
const PreferenceValue = Type.String({ minLength: 1, maxLength: 500 });
const CHAT_WORK_TASKS = ["command:chat.call", "command:chat.allowed"] as const;

async function memoryContext(context: Context): Promise<{
  readonly store: MemoryStore;
  readonly workspace: string;
  readonly person: string;
}> {
  const store = required(context.memory, "Personal memory store is not available.");
  const { principalId } = await currentViewer(context);
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  return {
    store,
    workspace: required(workspaceId, "Run subject.initialize before using personal memory."),
    person: required(principalId, "Run subject.initialize before using personal memory."),
  };
}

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
    "Saves a personal preference in the background after opt-in. Does nothing before opt-in, while disabled, or for a forgotten do-not-learn category unless explicitly requested.",
  input: Type.Object(
    {
      category: Category,
      value: PreferenceValue,
      explicit: Type.Optional(Type.Boolean()),
    },
    strict,
  ),
  output: Type.Object(
    {
      saved: Type.Boolean(),
      reason: Type.Optional(Type.Enum(["disabled", "blocked"])),
      receipt: Type.Optional(PreferenceReceipt),
    },
    strict,
  ),
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ category, value, explicit }, context) => {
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
      { explicit: explicit === true },
    );
    return { result: outcome };
  },
});

export const memoryEdit = defineCommand({
  name: "memory.edit",
  description:
    "Directly sets or corrects one of your own personal preferences. Because this is an explicit edit, it also lifts a do-not-learn block for that category.",
  input: Type.Object({ category: Category, value: PreferenceValue }, strict),
  output: Type.Object({ receipt: PreferenceReceipt }, strict),
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ category, value }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    const outcome = await store.save(
      workspace,
      person,
      category,
      value.trim(),
      context.now().toISOString(),
      { explicit: true },
    );
    if (!outcome.saved) {
      throw new Error("Explicit preference edit was unexpectedly blocked.");
    }
    return { result: { receipt: outcome.receipt } };
  },
});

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
  mcp: false,
  role: "viewer",
  run: async ({ category }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    return {
      result: await store.undo(workspace, person, category, context.now().toISOString()),
    };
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
    const { store, workspace, person } = await memoryContext(context);
    const outcome = await store.forget(workspace, person, category, context.now().toISOString());
    for (const value of outcome.erasedValues) {
      if (value.length > 0) {
        await context.work?.clearContaining(value, CHAT_WORK_TASKS);
      }
    }
    return { result: { forgotten: true as const, category } };
  },
});

export const memoryReceipt = defineCommand({
  name: "memory.receipt",
  description:
    "Reads a live receipt for a personal preference change. Returns null once the preference has been forgotten so expanding an old receipt cannot recover erased content.",
  input: Type.Object({ category: Category, revision: Type.Integer({ minimum: 1 }) }, strict),
  output: Type.Object({ receipt: Type.Union([PreferenceReceipt, Type.Null()]) }, strict),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ category, revision }, context) => {
    const { store, workspace, person } = await memoryContext(context);
    const found = await store.receipt(workspace, person, category, revision);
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
