// Typed postMessage bridge between Dipper's host shell and a sandboxed custom app iframe
// (concept/custom-apps.md). Every call is schema-checked and forwarded through Dipper's commands.
import {
  MAX_INTERACTION_FIELD,
  QueryInput,
  type CustomActionPreview,
  type CustomPythonResult,
  type InteractionRead,
} from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Api, DatasetAnswer, Inputs, QueryAnswer } from "../api.ts";

export type BridgeApi = Pick<
  Api,
  | "runCustomDataset"
  | "runCustomQuery"
  | "runCustomPython"
  | "previewCustomAction"
  | "runCustomAction"
  | "getCustomPref"
  | "setCustomPref"
  | "findAppRecords"
  | "insertAppRecord"
  | "updateAppRecord"
  | "deleteAppRecord"
  | "session"
>;

export const SandboxRequest = Type.Object({
  type: Type.Literal("dipper:request"),
  id: Type.String({ minLength: 1, maxLength: 120 }),
  method: Type.String({ minLength: 1, maxLength: 64 }),
  payload: Type.Optional(Type.Unknown()),
});
export type SandboxRequest = Static<typeof SandboxRequest>;

export const SandboxErrorEvent = Type.Object({
  type: Type.Literal("dipper:error"),
  message: Type.String(),
});

/**
 * A shortcut pressed while the app's frame holds the keyboard. A frame keeps its key presses to
 * itself, so the app hands over the ones that are Dipper's: ⌘ or Ctrl with K or J.
 */
export const SandboxKeyEvent = Type.Object({
  type: Type.Literal("dipper:key"),
  key: Type.Union([Type.Literal("k"), Type.Literal("j")]),
  metaKey: Type.Boolean(),
  ctrlKey: Type.Boolean(),
  shiftKey: Type.Boolean(),
});
export type SandboxKeyEvent = Static<typeof SandboxKeyEvent>;

/** Presses the app's shortcut on the page, so search and the chat answer as they do elsewhere. */
export function pressOnPage({ key, metaKey, ctrlKey, shiftKey }: SandboxKeyEvent): void {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      metaKey,
      ctrlKey,
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}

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

const PrefGetPayload = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 120 }),
});

const PrefSetPayload = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 120 }),
  value: Type.Unknown(),
});

const RecordMap = Type.Record(Type.String(), Type.Unknown());

const TableFindPayload = Type.Object({
  table: Type.String({ minLength: 1, maxLength: 64 }),
  filter: Type.Optional(RecordMap),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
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

const PythonRunPayload = Type.Object({
  fn: Type.String({ minLength: 1, maxLength: 96 }),
  input: Type.Optional(Type.Unknown()),
});

const ActionRequestPayload = Type.Object({
  command: Type.String({ minLength: 1, maxLength: 80 }),
  payload: Type.Optional(RecordMap),
});

/** Allows only internal Dipper paths (leading slash, no protocol-relative //, no scheme). */
const SAFE_INTERNAL_PATH = /^\/(?!\/)[A-Za-z0-9/_-]*(?:\?[A-Za-z0-9_=&%.-]*)?$/;

export interface BridgeDispatch {
  readonly capture?: boolean;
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
  return status;
}

async function handleDataset(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<DatasetAnswer> {
  if (!Value.Check(DatasetPayload, payload)) {
    throw new Error("dipper.dataset requires { dataset, inputs? }.");
  }
  const inputs: Inputs = payload.inputs ?? {};
  return api.runCustomDataset(appId, payload.dataset, inputs, isDraft);
}

async function handleQuery(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<QueryAnswer> {
  if (!Value.Check(QueryPayload, payload)) {
    throw new Error("dipper.query requires a valid Cube query.");
  }
  return api.runCustomQuery(appId, payload.query, isDraft);
}

async function handleUserCurrent(
  api: BridgeApi,
): Promise<{ readonly email: string; readonly name: string; readonly role: string }> {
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

function handleNavigate(payload: unknown, onNavigate: (path: string) => void): { path: string } {
  if (!Value.Check(NavigatePayload, payload) || !SAFE_INTERNAL_PATH.test(payload.path)) {
    throw new Error("dipper.navigate only accepts internal Dipper paths starting with '/'.");
  }
  onNavigate(payload.path);
  return { path: payload.path };
}

async function handlePrefGet(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<unknown> {
  if (!Value.Check(PrefGetPayload, payload)) {
    throw new Error("dipper.preferences.get requires { key }.");
  }
  return api.getCustomPref(appId, payload.key, isDraft);
}

async function handlePrefSet(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<unknown> {
  if (!Value.Check(PrefSetPayload, payload)) {
    throw new Error("dipper.preferences.set requires { key, value }.");
  }
  return api.setCustomPref(appId, payload.key, payload.value, isDraft);
}

async function handleTableFind(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<unknown> {
  if (!Value.Check(TableFindPayload, payload)) {
    throw new Error("dipper.tables.find requires { table, filter?, limit? }.");
  }
  return api.findAppRecords(appId, payload.table, {
    ...(payload.filter === undefined ? {} : { filter: payload.filter }),
    ...(payload.limit === undefined ? {} : { limit: payload.limit }),
    draft: isDraft,
  });
}

async function handleTableInsert(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<unknown> {
  if (!Value.Check(TableInsertPayload, payload)) {
    throw new Error("dipper.tables.insert requires { table, record }.");
  }
  return api.insertAppRecord(appId, payload.table, payload.record, isDraft);
}

async function handleTableUpdate(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<unknown> {
  if (!Value.Check(TableUpdatePayload, payload)) {
    throw new Error("dipper.tables.update requires { table, id, patch, version? }.");
  }
  return api.updateAppRecord(appId, payload.table, payload.id, payload.patch, {
    ...(payload.version === undefined ? {} : { version: payload.version }),
    draft: isDraft,
  });
}

async function handleTableDelete(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
): Promise<unknown> {
  if (!Value.Check(TableDeletePayload, payload)) {
    throw new Error("dipper.tables.delete requires { table, id }.");
  }
  return api.deleteAppRecord(appId, payload.table, payload.id, isDraft);
}

async function handlePythonRun(
  payload: unknown,
  appId: string,
  isDraft: boolean,
  api: BridgeApi,
  signal: AbortSignal | undefined,
): Promise<CustomPythonResult> {
  if (!Value.Check(PythonRunPayload, payload)) {
    throw new Error("dipper.python.run requires { fn, input? }.");
  }
  return api.runCustomPython(appId, payload.fn, payload.input, {
    draft: isDraft,
    ...(signal === undefined ? {} : { signal }),
  });
}

async function handleActionRequest(call: BridgeDispatch): Promise<unknown> {
  if (!Value.Check(ActionRequestPayload, call.request.payload)) {
    throw new Error("dipper.actions.request requires { command, payload? }.");
  }
  const { command, payload = {} } = call.request.payload;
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

type MethodHandler = (call: BridgeDispatch) => Promise<unknown>;

const HANDLERS: Readonly<Record<string, MethodHandler>> = {
  dataset: async ({ request, appId, isDraft, api }) =>
    handleDataset(request.payload, appId, isDraft, api),
  query: async ({ request, appId, isDraft, api }) =>
    handleQuery(request.payload, appId, isDraft, api),
  "user.current": async ({ api }) => handleUserCurrent(api),
  navigate: async ({ request, onNavigate }) =>
    Promise.resolve(handleNavigate(request.payload, onNavigate)),
  "preferences.get": async ({ request, appId, isDraft, api }) =>
    handlePrefGet(request.payload, appId, isDraft, api),
  "preferences.set": async ({ request, appId, isDraft, api }) =>
    handlePrefSet(request.payload, appId, isDraft, api),
  "tables.find": async ({ request, appId, isDraft, api }) =>
    handleTableFind(request.payload, appId, isDraft, api),
  "tables.insert": async ({ request, appId, isDraft, api }) =>
    handleTableInsert(request.payload, appId, isDraft, api),
  "tables.update": async ({ request, appId, isDraft, api }) =>
    handleTableUpdate(request.payload, appId, isDraft, api),
  "tables.delete": async ({ request, appId, isDraft, api }) =>
    handleTableDelete(request.payload, appId, isDraft, api),
  "python.run": async ({ request, appId, isDraft, api, signal }) =>
    handlePythonRun(request.payload, appId, isDraft, api, signal),
  "actions.request": async (call) => handleActionRequest(call),
};

// The local picker can write too. A screenshot must never trigger an action on mount.
const CAPTURE_READS = new Set([
  "dataset",
  "query",
  "user.current",
  "preferences.get",
  "tables.find",
]);

/** Executes one validated postMessage SDK request from a sandboxed custom app iframe. */
export async function dispatchBridgeCall(call: BridgeDispatch): Promise<BridgeResponse> {
  try {
    if (call.capture === true && !CAPTURE_READS.has(call.request.method)) {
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
