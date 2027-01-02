// Typed postMessage bridge between Dipper's host shell and a sandboxed custom app iframe
// (concept/custom-apps.md). Every call is schema-checked and forwarded through Dipper's commands.
import {
  MAX_INTERACTION_FIELD,
  QueryInput,
  csvField,
  type CustomActionPreview,
  type InteractionRead,
} from "@dipper/core/browser";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { AppApi, BridgeApi } from "../api.ts";
import { browserCsv } from "../browser-csv.ts";

/** Whether the page can run what custom code asks for. A view in a chat can't. */
export const canBridge = (api: AppApi | BridgeApi): api is BridgeApi =>
  api.session !== undefined && api.findAppRecords !== undefined;

export const SandboxRequest = Type.Object({
  type: Type.Literal("dipper:request"),
  id: Type.String({ minLength: 1, maxLength: 120 }),
  method: Type.String({ minLength: 1, maxLength: 64 }),
  payload: Type.Optional(Type.Unknown()),
});
export type SandboxRequest = Static<typeof SandboxRequest>;

const DatasetPayload = Type.Object({
  dataset: Type.String({ minLength: 1, maxLength: 64 }),
  inputs: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

const QueryPayload = Type.Object({
  query: QueryInput,
});

const NavigatePayload = Type.Object({
  path: Type.String({ minLength: 1, maxLength: 500 }),
});

const DownloadPayload = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  rows: Type.Array(
    Type.Array(Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]), {
      maxItems: 200,
    }),
    { minItems: 1, maxItems: 10_000 },
  ),
  separator: Type.Optional(Type.Enum([",", ";", "\t", "|"])),
});

/** The app's rows, headings included, as text another tool can read. */
function fileText(rows: Static<typeof DownloadPayload>["rows"], separator: string): string {
  return rows
    .map((row) => `${row.map((cell) => csvField(cell, separator)).join(separator)}\r\n`)
    .join("");
}

/** The file's name with nothing a file system reads as more than a name, ending as plain text does. */
function fileName(name: string): string {
  const plain = name.replaceAll(/[^\p{L}\p{N} ._()-]+/gu, "-").replace(/^[. ]+/u, "");
  return /[^.]\.(?:csv|tsv|txt)$/iu.test(plain) ? plain : `${plain === "" ? "file" : plain}.csv`;
}

const PrefGetPayload = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 120 }),
});

const PrefSetPayload = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 120 }),
  value: Type.Unknown(),
});

const RecordMap = Type.Record(Type.String(), Type.Unknown());

/** The most records one call reads, as app.table.find allows. */
const MOST_RECORDS = 10_000;

const TableFindPayload = Type.Object({
  table: Type.String({ minLength: 1, maxLength: 64 }),
  filter: Type.Optional(RecordMap),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: MOST_RECORDS })),
});

const TablePagePayload = Type.Object({
  ...TableFindPayload.properties,
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
});

const TableInsertPayload = Type.Object({
  table: Type.String({ minLength: 1, maxLength: 64 }),
  record: RecordMap,
});

const TableUpdatePayload = Type.Object({
  table: Type.String({ minLength: 1, maxLength: 64 }),
  id: Type.String({ minLength: 1, maxLength: 120 }),
  patch: RecordMap,
  version: Type.Optional(Type.Integer({ minimum: 1 })),
});

const TableDeletePayload = Type.Object({
  table: Type.String({ minLength: 1, maxLength: 64 }),
  id: Type.String({ minLength: 1, maxLength: 120 }),
});

const FunctionPayload = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 64 }),
  params: Type.Optional(RecordMap),
});

const ActionRequestPayload = Type.Object({
  command: Type.String({ minLength: 1, maxLength: 80 }),
  payload: Type.Optional(RecordMap),
});

/** Allows only internal Dipper paths (leading slash, no protocol-relative //, no scheme). */
const SAFE_INTERNAL_PATH = /^\/(?!\/)[A-Za-z0-9/_-]*(?:\?[A-Za-z0-9_=&%.-]*)?$/;
const NAVIGATE_REFUSAL = "dipper.navigate only accepts internal Dipper paths starting with '/'.";

export interface BridgeDispatch {
  readonly capture?: boolean;
  /** In a capture, whether saves go to a copy that is thrown away (app-custom-scratch.ts). */
  readonly scratch?: boolean;
  readonly request: SandboxRequest;
  readonly appId: string;
  readonly isDraft: boolean;
  readonly api: BridgeApi;
  readonly onNavigate: (path: string) => void;
  readonly signal?: AbortSignal | undefined;
  readonly onConfirmAction?: ((preview: CustomActionPreview) => Promise<boolean>) | undefined;
}

export type BridgeResponse =
  | {
      readonly type: "dipper:response";
      readonly id: string;
      readonly ok: true;
      readonly result: unknown;
    }
  | {
      readonly type: "dipper:response";
      readonly id: string;
      readonly ok: false;
      readonly error: string;
    };

const Rows = Type.Object({ rows: Type.Array(Type.Unknown()) });
const Current = Type.Object({ current: Rows });

function short(value: string): boolean {
  return value.length <= MAX_INTERACTION_FIELD;
}

function fitsRange(range: string | readonly string[]): boolean {
  return typeof range === "string" ? short(range) : range.every(short);
}

function querySummary({ measures = [], timeDimensions = [] }: QueryInput) {
  // Omit rather than truncate: a shortened name or range might match a different expectation.
  return {
    measures: measures.filter(short).slice(0, 12),
    timeDimensions: timeDimensions
      .filter(({ dimension }) => short(dimension))
      .slice(0, 6)
      .map(({ dimension, dateRange }) => ({
        dimension,
        ...(dateRange !== undefined && fitsRange(dateRange) ? { dateRange } : {}),
      })),
  };
}

function fileRows(payload: unknown): { readonly rows?: number } {
  return Value.Check(DownloadPayload, payload) ? { rows: payload.rows.length } : {};
}

/** Summarize the validated host exchange, never a success message supplied by the frame. */
export function captureRead(request: SandboxRequest, response: BridgeResponse): InteractionRead {
  const { method, payload } = request;
  const status = response.ok
    ? { method, ok: true }
    : { method, ok: false, error: response.error.slice(0, 240) };
  const result = response.ok ? response.result : undefined;
  if (method === "dataset" && Value.Check(DatasetPayload, payload)) {
    return {
      ...status,
      dataset: payload.dataset,
      ...(Value.Check(Current, result) ? { rows: result.current.rows.length } : {}),
    };
  }
  if (method === "query" && Value.Check(QueryPayload, payload)) {
    return {
      ...status,
      ...querySummary(payload.query),
      ...(Value.Check(Rows, result) ? { rows: result.rows.length } : {}),
    };
  }
  return method === "download" ? { ...status, ...fileRows(payload) } : status;
}

type MethodHandler = (call: BridgeDispatch) => Promise<unknown>;

/** A handler that runs only with a payload its schema accepts, and refuses any other in one line. */
function checked<Schema extends TSchema>(
  schema: Schema,
  refusal: string,
  run: (payload: Static<Schema>, call: BridgeDispatch) => Promise<unknown>,
): MethodHandler {
  return async (call) => {
    const { payload } = call.request;
    if (!Value.Check(schema, payload)) {
      throw new Error(refusal);
    }
    return run(payload, call);
  };
}

async function currentUser({ api }: BridgeDispatch): Promise<{
  readonly email: string;
  readonly name: string;
  readonly role: string;
}> {
  const session = await api.session();
  if (session.current === null || session.role === null) {
    throw new Error("Sign in first.");
  }
  return {
    email: session.current,
    name: session.name ?? session.current,
    role: session.role,
  };
}

async function requestAction(
  { command, payload = {} }: Static<typeof ActionRequestPayload>,
  call: BridgeDispatch,
): Promise<unknown> {
  const preview = await call.api.previewCustomAction(call.appId, command, payload, call.isDraft);
  if (call.onConfirmAction === undefined) {
    throw new Error("Action confirmation isn't available here.");
  }
  const approved = await call.onConfirmAction(preview);
  if (!approved) {
    throw new Error("Action cancelled by user.");
  }
  const executed = await call.api.runCustomAction(call.appId, command, payload);
  return executed.result;
}

const HANDLERS: Readonly<Record<string, MethodHandler>> = {
  dataset: checked(
    DatasetPayload,
    "dipper.dataset requires { dataset, inputs? }.",
    async ({ dataset, inputs = {} }, { api, appId, isDraft }) =>
      api.runCustomDataset(appId, dataset, inputs, isDraft),
  ),
  query: checked(
    QueryPayload,
    "dipper.query requires a valid Cube query.",
    async ({ query }, { api, appId, isDraft }) => api.runCustomQuery(appId, query, isDraft),
  ),
  "user.current": currentUser,
  navigate: checked(NavigatePayload, NAVIGATE_REFUSAL, async ({ path }, { onNavigate }) => {
    if (!SAFE_INTERNAL_PATH.test(path)) {
      throw new Error(NAVIGATE_REFUSAL);
    }
    onNavigate(path);
    return Promise.resolve({ path });
  }),
  download: checked(
    DownloadPayload,
    "dipper.download requires { name, rows, separator? }: 1 to 10,000 rows, each a list of up to 200 cells that are text, a number, true, false or null.",
    async ({ name, rows, separator = "," }, { appId, isDraft, capture }) => {
      const file = fileName(name);
      // A check proves the button works, and saves nothing.
      if (capture !== true) {
        await browserCsv({ app: appId, draft: isDraft }, rows.length, file, () =>
          fileText(rows, separator),
        );
      }
      return { name: file, rows: rows.length };
    },
  ),
  "preferences.get": checked(
    PrefGetPayload,
    "dipper.preferences.get requires { key }.",
    async ({ key }, { api, appId, isDraft }) => api.getCustomPref(appId, key, isDraft),
  ),
  "preferences.set": checked(
    PrefSetPayload,
    "dipper.preferences.set requires { key, value }.",
    async ({ key, value }, { api, appId, isDraft }) =>
      api.setCustomPref(appId, key, value, isDraft),
  ),
  "tables.find": checked(
    TableFindPayload,
    "dipper.tables.find requires { table, filter?, limit? }.",
    // Without a limit the app takes this for the whole table, so part of one is refused.
    async ({ table, filter, limit }, { api, appId, isDraft }) => {
      const { records, total } = await api.findAppRecords(appId, table, {
        ...(filter === undefined ? {} : { filter }),
        limit: limit ?? MOST_RECORDS,
        draft: isDraft,
      });
      if (limit === undefined && total > records.length) {
        throw new Error(
          `${table} has ${total.toLocaleString("en-US")} matching records, and dipper.tables.find returns at most ${MOST_RECORDS.toLocaleString("en-US")}. Pass a limit for the newest ones, or read them in pages with dipper.tables.page.`,
        );
      }
      return records;
    },
  ),
  "tables.page": checked(
    TablePagePayload,
    "dipper.tables.page requires { table, filter?, limit?, offset? }.",
    async ({ table, filter, limit, offset }, { api, appId, isDraft }) =>
      api.findAppRecords(appId, table, {
        ...(filter === undefined ? {} : { filter }),
        ...(limit === undefined ? {} : { limit }),
        ...(offset === undefined ? {} : { offset }),
        draft: isDraft,
      }),
  ),
  "tables.insert": checked(
    TableInsertPayload,
    "dipper.tables.insert requires { table, record }.",
    async ({ table, record }, { api, appId, isDraft }) =>
      api.insertAppRecord(appId, table, record, isDraft),
  ),
  "tables.update": checked(
    TableUpdatePayload,
    "dipper.tables.update requires { table, id, patch, version? }.",
    async ({ table, id, patch, version }, { api, appId, isDraft }) =>
      api.updateAppRecord(appId, table, id, patch, {
        ...(version === undefined ? {} : { version }),
        draft: isDraft,
      }),
  ),
  "tables.delete": checked(
    TableDeletePayload,
    "dipper.tables.delete requires { table, id }.",
    async ({ table, id }, { api, appId, isDraft }) =>
      api.deleteAppRecord(appId, table, id, isDraft),
  ),
  function: checked(
    FunctionPayload,
    "dipper.function requires { name, params? }.",
    async ({ name, params = {} }, { api, appId, isDraft, signal }) =>
      api.runCustomFunction(appId, name, params, {
        draft: isDraft,
        ...(signal === undefined ? {} : { signal }),
      }),
  ),
  "actions.request": checked(
    ActionRequestPayload,
    "dipper.actions.request requires { command, payload? }.",
    requestAction,
  ),
};

// The local picker can write too. A screenshot must never trigger an action on mount.
const CAPTURE_READS = new Set([
  "dataset",
  "query",
  "user.current",
  "preferences.get",
  "tables.find",
  "tables.page",
  "download",
]);

/** What a test of a draft may also do, since its browser sends these to a throwaway copy. */
const SCRATCH_WRITES = new Set([
  "preferences.set",
  "tables.insert",
  "tables.update",
  "tables.delete",
]);

const captureAllows = ({ request, isDraft, scratch }: BridgeDispatch): boolean =>
  CAPTURE_READS.has(request.method) ||
  (scratch === true && isDraft && SCRATCH_WRITES.has(request.method));

/** Executes one validated postMessage SDK request from a sandboxed custom app iframe. */
export async function dispatchBridgeCall(call: BridgeDispatch): Promise<BridgeResponse> {
  try {
    if (call.capture === true && !captureAllows(call)) {
      throw new Error("This SDK method is unavailable in a read-only screenshot.");
    }
    const handler = Object.hasOwn(HANDLERS, call.request.method)
      ? HANDLERS[call.request.method]
      : undefined;
    if (handler === undefined) {
      throw new Error(`SDK method "${call.request.method}" is not enabled.`);
    }
    const result = await handler(call);
    return { type: "dipper:response", id: call.request.id, ok: true, result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Host rejected the request.";
    return { type: "dipper:response", id: call.request.id, ok: false, error: message };
  }
}
