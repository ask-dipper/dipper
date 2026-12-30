// What a card's code may do besides draw, as far as the card's `capabilities` name it
// (concept/custom-components.md#what-a-card-may-do). Each call is a message to the page, which
// checks it against the card and runs it as the person looking, so nothing here grants anything.
import { holdReady } from "./frame.ts";
import type { Cell } from "./types.ts";

/** Who is looking at the card. */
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

/** What one of the app's Python functions returned. Say on the card that it is a custom calculation. */
export interface FunctionResult {
  readonly label: string;
  readonly function: string;
  readonly summary?: string;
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

type Fields = Readonly<Record<string, unknown>>;

export interface Dipper {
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

async function ask<Result>(method: string, payload: Fields = {}): Promise<Result> {
  if (!listening) {
    listening = true;
    window.addEventListener("message", hear);
  }
  const id = `call_${String(nextCall)}`;
  nextCall += 1;
  return new Promise<Result>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    window.parent.postMessage({ type: "dipper:request", id, method, payload }, "*");
  });
}

/** Long enough for the code to draw what a read returned. */
const DRAW_MS = 50;

/** A read a picture of the card waits for, so it never shows a card still loading its records. */
async function read<Result>(method: string, payload?: Fields): Promise<Result> {
  const release = holdReady();
  try {
    return await ask<Result>(method, payload);
  } finally {
    setTimeout(release, DRAW_MS);
  }
}

export const dipper: Dipper = {
  user: { current: async () => read("user.current") },
  preferences: {
    get: async (key) => read("preferences.get", { key }),
    set: async (key, value) => ask("preferences.set", { key, value }),
  },
  tables: {
    find: async (table, filter, options) =>
      read("tables.find", {
        table,
        ...(filter === undefined ? {} : { filter }),
        ...(options?.limit === undefined ? {} : { limit: options.limit }),
      }),
    insert: async (table, record) => ask("tables.insert", { table, record }),
    update: async (table, id, patch, options) =>
      ask("tables.update", {
        table,
        id,
        patch,
        ...(options?.version === undefined ? {} : { version: options.version }),
      }),
    delete: async (table, id) => ask("tables.delete", { table, id }),
  },
  function: async (name, params) =>
    ask("function", { name, ...(params === undefined ? {} : { params }) }),
  actions: {
    request: async (command, payload) =>
      ask("actions.request", { command, ...(payload === undefined ? {} : { payload }) }),
  },
};
