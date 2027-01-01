// What custom code asks Dipper for, as far as its `capabilities` name it
// (concept/custom-code.md#dippers-own-modules). Each call is a message to the page, which checks it
// and runs it as the person looking, so nothing here grants anything.
import { holdReady, mustHaveHost } from "./frame.ts";
import type { Cell, Column, Dates, Row } from "./types.ts";

/** Who is looking. */
export interface Viewer {
  readonly email: string;
  readonly name: string;
  readonly role: string;
}

/** A record in one of the app's tables. */
export interface SavedRecord {
  readonly id: string;
  /** Goes up by one with each change. */
  readonly version: number;
  /** Its columns, as the table's file declares them. */
  readonly data: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

/** What one of the app's Python functions returned. Say beside it that it is a custom calculation. */
export interface FunctionResult {
  readonly label: string;
  readonly function: string;
  readonly summary?: string;
  /** How long it ran, in milliseconds. */
  readonly ms: number;
  readonly warnings: readonly string[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly tables: Readonly<
    Record<
      string,
      {
        readonly columns: readonly unknown[];
        readonly rows: readonly Readonly<Record<string, Cell>>[];
        readonly truncated: boolean;
      }
    >
  >;
}

interface Rows<When> {
  readonly dates: When;
  readonly rows: readonly Row[];
  readonly truncated: boolean;
}

/** What dipper.dataset returns. */
export interface DatasetAnswer {
  readonly columns: readonly Column[];
  readonly current: Rows<Dates | null>;
  readonly comparison: Rows<Dates> | null;
  /** Each measure over all the rows, when one of the app's tables shows totals. */
  readonly totals?: Row;
  /** Why there is no comparison, when the person asked for one. */
  readonly note: string | null;
  /** The instant the data is complete up to, or null when it isn't known. */
  readonly asOf: string | null;
}

/** What dipper.query returns. */
export interface QueryAnswer {
  readonly columns: readonly Column[];
  readonly rows: readonly Row[];
  readonly total?: number;
  readonly truncated: boolean;
  readonly asOf: string | null;
}

type Fields = Readonly<Record<string, unknown>>;

export interface Dipper {
  /** Runs one of the app's datasets. Only in a custom app, since a card's data is in its props. */
  readonly dataset: (dataset: string, inputs?: Fields) => Promise<DatasetAnswer>;
  /** Runs a Cube query of members the app's capabilities name. Only in a custom app. */
  readonly query: (query: Fields) => Promise<QueryAnswer>;
  /** Opens another page of Dipper, such as /apps/weekly-sales. Only in a custom app. */
  readonly navigate: (path: string) => Promise<{ readonly path: string }>;
  /** Saves a text file to the person's computer. Only in a custom app. */
  readonly download: (file: {
    readonly name: string;
    readonly rows: readonly (readonly Cell[])[];
    readonly separator?: "," | ";" | "\t" | "|";
  }) => Promise<{ readonly name: string; readonly rows: number }>;
  readonly user: { readonly current: () => Promise<Viewer> };
  /** Each person's own settings for the app. A key never set reads as null. */
  readonly preferences: {
    readonly get: (key: string) => Promise<unknown>;
    readonly set: (key: string, value: unknown) => Promise<unknown>;
  };
  /** Records everyone who may see the app shares. */
  readonly tables: {
    readonly find: (
      table: string,
      filter?: Fields,
      options?: { readonly limit?: number },
    ) => Promise<SavedRecord[]>;
    /** One page of records, newest first, with how many match in all. */
    readonly page: (
      table: string,
      filter?: Fields,
      options?: { readonly limit?: number; readonly offset?: number },
    ) => Promise<{ readonly records: SavedRecord[]; readonly total: number }>;
    readonly insert: (table: string, record: Fields) => Promise<SavedRecord>;
    /** Give the version read to refuse a change over someone else's. */
    readonly update: (
      table: string,
      id: string,
      patch: Fields,
      options?: { readonly version?: number },
    ) => Promise<SavedRecord>;
    readonly delete: (
      table: string,
      id: string,
    ) => Promise<{ readonly deleted: true; readonly id: string }>;
  };
  /** Runs one of the app's Python functions. */
  readonly function: (name: string, params?: Fields) => Promise<FunctionResult>;
  /** Asks the person to approve a Dipper command, then runs it. Rejects when they say no. */
  readonly actions: {
    readonly request: (command: string, payload?: Fields) => Promise<unknown>;
  };
}

interface Waiting {
  readonly resolve: (result: never) => void;
  readonly reject: (error: Error) => void;
}

const waiting = new Map<string, Waiting>();
let nextCall = 1;
let listening = false;

function isResponse(value: unknown): value is {
  readonly type: "dipper:response";
  readonly id: string;
  readonly ok: boolean;
  /** The page's own answer, whose shape its schemas have checked. */
  readonly result: never;
  readonly error?: unknown;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === "dipper:response" &&
    "id" in value &&
    typeof value.id === "string"
  );
}

function hear(event: MessageEvent<unknown>): void {
  if (event.source !== window.parent || !isResponse(event.data)) {
    return;
  }
  const { id, ok, result, error } = event.data;
  const call = waiting.get(id);
  waiting.delete(id);
  if (ok) {
    call?.resolve(result);
  } else {
    call?.reject(new Error(typeof error === "string" ? error : "Dipper refused the call."));
  }
}

/** What the code gave, without the parts it left out. */
const given = (payload: Fields): Fields =>
  Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));

async function ask<Result>(method: string, payload: Fields = {}): Promise<Result> {
  mustHaveHost(`dipper.${method}`);
  if (!listening) {
    listening = true;
    window.addEventListener("message", hear);
  }
  const id = `call_${String(nextCall)}`;
  nextCall += 1;
  return new Promise<Result>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    window.parent.postMessage({ type: "dipper:request", id, method, payload: given(payload) }, "*");
  });
}

/** Long enough for the code to draw what a read returned. */
const DRAW_MS = 50;

/** A read a picture waits for, so it never shows a card still loading its records. */
async function read<Result>(method: string, payload?: Fields): Promise<Result> {
  const release = holdReady();
  try {
    return await ask<Result>(method, payload);
  } finally {
    setTimeout(release, DRAW_MS);
  }
}

export const dipper: Dipper = {
  dataset: async (dataset, inputs) => read("dataset", { dataset, inputs }),
  query: async (query) => read("query", { query }),
  navigate: async (path) => ask("navigate", { path }),
  download: async (file) => ask("download", file),
  user: { current: async () => read("user.current") },
  preferences: {
    get: async (key) => read("preferences.get", { key }),
    set: async (key, value) => ask("preferences.set", { key, value }),
  },
  tables: {
    find: async (table, filter, options) =>
      read("tables.find", { table, filter, limit: options?.limit }),
    page: async (table, filter, options) =>
      read("tables.page", { table, filter, limit: options?.limit, offset: options?.offset }),
    insert: async (table, record) => ask("tables.insert", { table, record }),
    update: async (table, id, patch, options) =>
      ask("tables.update", { table, id, patch, version: options?.version }),
    delete: async (table, id) => ask("tables.delete", { table, id }),
  },
  function: async (name, params) => ask("function", { name, params }),
  actions: {
    request: async (command, payload) => ask("actions.request", { command, payload }),
  },
};
