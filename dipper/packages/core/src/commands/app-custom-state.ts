// Commands for custom app personal preferences and shared operational tables
// (concept/custom-apps.md#persistence-privacy-and-safe-upgrades).
import { AppId, Name } from "@dipper/contracts";
import Type from "typebox";
import {
  deleteCustomRecord,
  findCustomRecords,
  getCustomPreference,
  insertCustomRecord,
  insertCustomRecords,
  restoreKeptRecords,
  setCustomPreference,
  updateCustomRecord,
} from "../apps/custom/state.ts";
import { CustomRecord } from "../apps/custom/state-store.ts";
import { FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";

const PrefKey = Type.String({
  minLength: 1,
  maxLength: 120,
  pattern: "^[A-Za-z0-9._:-]+$",
  description: "Preference key scoped to this app and the signed-in person.",
});

const RecordId = Type.String({
  minLength: 1,
  maxLength: 120,
  description: "Dipper-managed record identifier.",
});

const RecordFields = Type.Record(Type.String(), Type.Unknown(), {
  description: "Column values validated against tables/<table>.yaml.",
});

const PrefResult = Type.Object({ key: PrefKey, value: Type.Unknown() }, strict);

const TableFindResult = Type.Object(
  {
    app: AppId,
    table: Name,
    scope: Type.Enum(["live", "draft", "kept"]),
    records: Type.Array(CustomRecord),
    total: Type.Integer({
      minimum: 0,
      description: "Every record that matches, including those past this page.",
    }),
  },
  strict,
);

export const appCustomPrefGet = defineCommand({
  name: "app.custom.pref.get",
  summary: "Reads one personal preference for a custom app.",
  description:
    "Returns one per-user preference saved by the signed-in person for an app whose code has the preferences capability, or null when unset. Draft previews read isolated draft preferences.",
  input: Type.Object({ app: AppId, key: PrefKey, draft: FromDraft }, strict),
  output: PrefResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async (input, context) => ({ result: await getCustomPreference(context, input) }),
});

export const appCustomPrefSet = defineCommand({
  name: "app.custom.pref.set",
  summary: "Saves or clears one personal preference for a custom app.",
  description:
    "Saves a per-user preference for the signed-in person in an app whose code has the preferences capability. Pass null to clear it. Draft previews write only to isolated draft preferences.",
  input: Type.Object({ app: AppId, key: PrefKey, value: Type.Unknown(), draft: FromDraft }, strict),
  output: PrefResult,
  effects: "write",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async (input, context) => ({ result: await setCustomPreference(context, input) }),
});

export const appTableFind = defineCommand({
  name: "app.table.find",
  summary: "Queries records stored in a custom app's operational table.",
  example: { app: "customer-workbench", table: "winback_notes", limit: 25 },
  description:
    "Reads typed operational records stored by a custom app or a dashboard's custom cards (such as notes, assignments, saved segments, or scenarios). Filter matches column values exactly. Returns the newest 100 unless limit says otherwise, and total says how many match in all: raise limit or pass offset to read the rest. Enforces the caller's access to the app; draft: true reads isolated draft scratch records. kept: true reads the draft records a publish left out of the live app or a discard dropped, which Dipper keeps for 30 days. For an app that was never published, only its owner and admins can read them.",
  guidance:
    "Use when a person asks about live operational records kept inside a custom app or a dashboard's custom cards (notes, owners, stages, saved segments, or scenarios) alongside Cube metrics.",
  input: Type.Object(
    {
      app: AppId,
      table: Name,
      filter: Type.Optional(RecordFields),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 10_000 })),
      offset: Type.Optional(
        Type.Integer({ minimum: 0, description: "How many of the newest records to skip." }),
      ),
      draft: FromDraft,
      kept: Type.Optional(
        Type.Boolean({
          description:
            "Read the draft records a publish left out or a discard dropped. Editors only. app.table.restore adds them to the live app or a draft.",
        }),
      ),
    },
    strict,
  ),
  output: TableFindResult,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (input, context) => ({ result: await findCustomRecords(context, input) }),
});

export const appTableInsert = defineCommand({
  name: "app.table.insert",
  summary: "Inserts a typed record into a custom app's operational table.",
  example: {
    app: "customer-workbench",
    table: "winback_notes",
    record: { customer_key: "cust_1", stage: "outreach", note: "Sent 15% offer" },
  },
  description:
    "Validates a record against apps/<app>/tables/<table>.yaml and inserts it with audit metadata. Respects the table's write policy (editors by default) and isolates draft writes from live records. An app's first publish can copy the draft's records to the live app; a later one leaves them out. Use app.table.insert_many for several records.",
  input: Type.Object({ app: AppId, table: Name, record: RecordFields, draft: FromDraft }, strict),
  output: CustomRecord,
  effects: "write",
  mcp: "developer",
  agent: false,
  role: "viewer",
  run: async (input, context) => ({ result: await insertCustomRecord(context, input) }),
});

export const appTableInsertMany = defineCommand({
  name: "app.table.insert_many",
  summary: "Inserts several typed records into a custom app's operational table at once.",
  example: {
    app: "customer-workbench",
    table: "winback_notes",
    records: [
      { customer_key: "cust_1", note: "Sent 15% offer" },
      { customer_key: "cust_2", note: "Asked for a call" },
    ],
  },
  description:
    "Validates up to 500 records against apps/<app>/tables/<table>.yaml and inserts them all, or none when one doesn't check. Follows the same write policy and draft isolation as app.table.insert.",
  input: Type.Object(
    {
      app: AppId,
      table: Name,
      records: Type.Array(RecordFields, { minItems: 1, maxItems: 500 }),
      draft: FromDraft,
    },
    strict,
  ),
  output: Type.Object({ records: Type.Array(CustomRecord) }, strict),
  effects: "write",
  mcp: "developer",
  agent: false,
  role: "viewer",
  run: async (input, context) => ({
    result: { records: await insertCustomRecords(context, input) },
  }),
});

export const appTableRestore = defineCommand({
  name: "app.table.restore",
  summary: "Adds the draft records a publish or a discard set aside to a custom app's table.",
  example: { app: "customer-workbench", table: "winback_notes" },
  description:
    "Moves every kept draft record of one table into the live app, with who wrote each and when: those a publish left out, and those of a discarded draft. Dipper keeps them for 30 days after that. draft: true moves them into the app's draft instead, for an app that was never published or a table the live app doesn't have. For an app whose only draft was discarded, first create it again with app.custom.create, the same ID and the same tables. Only its owner and admins can restore those. Records already in the table stay. Nothing moves when a record doesn't fit the table's columns. Read them first with app.table.find and kept: true. Follows the table's write policy.",
  guidance:
    "Use when records saved in an app's draft are missing after it was published or discarded. Tell the person how many there are before restoring them.",
  input: Type.Object({ app: AppId, table: Name, draft: FromDraft }, strict),
  output: Type.Object({ app: AppId, table: Name, restored: Type.Integer({ minimum: 1 }) }, strict),
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async (input, context) => ({
    result: {
      app: input.app,
      table: input.table,
      restored: await restoreKeptRecords(context, input),
    },
  }),
});

export const appTableUpdate = defineCommand({
  name: "app.table.update",
  summary: "Updates a typed record in a custom app's operational table.",
  example: {
    app: "customer-workbench",
    table: "winback_notes",
    id: "00000000-0000-4000-8000-000000000001",
    patch: { stage: "replied" },
    version: 1,
  },
  description:
    "Merges column updates validated against apps/<app>/tables/<table>.yaml. Columns you leave out keep what other people saved, even at the same moment. Pass version for optimistic concurrency; if the record changed since, returns conflict.",
  input: Type.Object(
    {
      app: AppId,
      table: Name,
      id: RecordId,
      patch: RecordFields,
      version: Type.Optional(Type.Integer({ minimum: 1 })),
      draft: FromDraft,
    },
    strict,
  ),
  output: CustomRecord,
  effects: "write",
  mcp: "developer",
  agent: false,
  role: "viewer",
  run: async (input, context) => ({ result: await updateCustomRecord(context, input) }),
});

export const appTableDelete = defineCommand({
  name: "app.table.delete",
  summary: "Deletes a record from an app's operational table.",
  example: {
    app: "customer-workbench",
    table: "winback_notes",
    id: "00000000-0000-4000-8000-000000000001",
  },
  description:
    "Removes one record from an app's operational table, honoring the table's write policy and draft isolation.",
  input: Type.Object({ app: AppId, table: Name, id: RecordId, draft: FromDraft }, strict),
  output: Type.Object({ deleted: Type.Literal(true), id: RecordId }, strict),
  effects: "write",
  mcp: "developer",
  agent: false,
  role: "viewer",
  run: async (input, context) => ({ result: await deleteCustomRecord(context, input) }),
});
