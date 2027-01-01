// What the one log keeps of a command and of a change in another tool (concept/measurement.md#the-action-log).
// Kept for the contract term, unlike usage: neither private reading nor request or attempt
// identifiers go here. An action without an outcome means UNKNOWN, including across a crash. It
// never expires into permission to try the effect again.
import { createHash, randomUUID } from "node:crypto";
import Type, { type Static, type TProperties } from "typebox";
import { GrantDetails } from "../access/grants.ts";
import { personOf } from "../access/person.ts";
import type { CallContext } from "../calls/caller.ts";
import { CommandError, required } from "../errors.ts";
import { SubjectId } from "../repo/subject.ts";
import { strict } from "../strict.ts";
import type { OutsideChange } from "./outside-change.ts";

// Only the command constructs metadata, after checking access. Never persist its raw input.
export const BundleRevision = Type.String({ pattern: "^[0-9a-f]{64}$" });
const Report = {
  format: Type.Literal("csv"),
  verifiedSession: Type.Boolean(),
  reportedRows: Type.Integer({ minimum: 0, maximum: 20_000 }),
};
const ExportSubject = Type.Union([
  Type.Object({ kind: Type.Enum(["app", "analysis"]), id: SubjectId }, strict),
  Type.Null(),
]);
const Reference = Type.String({ minLength: 1, maxLength: 200 });
const Name = Type.String({ minLength: 1 });
const Names = Type.Array(Name);
const Role = Type.Enum(["viewer", "editor", "developer"]);
const maybe = Type.Optional;
const Some = Type.Array(Name, { minItems: 1 });
const Holding = ["scope.give", "scope.take"] as const;
const change = <const Op extends string, P extends TProperties>(ops: readonly Op[], fields: P) =>
  Type.Object({ op: Type.Enum([...ops]), ...fields }, strict);
/** One op of access.edit and whom or what it changes, without the descriptions people write. */
export const AccountChange = Type.Union([
  change(["person.add"], {
    email: Name,
    role: Role,
    admin: maybe(Type.Boolean()),
    groups: maybe(Names),
    scopes: maybe(Names),
  }),
  change(["person.change"], { email: Name, role: Role, admin: maybe(Type.Boolean()) }),
  change(["person.change"], { email: Name, admin: Type.Boolean() }),
  change(["person.remove"], { email: Name }),
  change(["group.create"], { group: Name, people: maybe(Names) }),
  change(["group.add_people", "group.remove_people"], { group: Name, people: Some }),
  change(["group.describe", "group.remove"], { group: Name }),
  change(["group.rename"], { group: Name, to: Name }),
  change(["scope.create"], { scope: Name, people: maybe(Names), groups: maybe(Names) }),
  // Either list may come empty beside the other.
  change(Holding, { scope: Name, people: Some, groups: maybe(Names) }),
  change(Holding, { scope: Name, people: maybe(Names), groups: Some }),
  change(["scope.describe", "scope.remove"], { scope: Name }),
  change(["scope.rename"], { scope: Name, to: Name }),
]);
export type AccountChange = Static<typeof AccountChange>;
export const AuditMetadata = Type.Union([
  GrantDetails,
  Type.Object(
    { grant: Type.Literal("account"), changes: Type.Array(AccountChange, { minItems: 1 }) },
    strict,
  ),
  // Never the chat's title, or anything said in it.
  Type.Object(
    {
      grant: Type.Literal("chat"),
      conversation: Reference,
      /** Who got the chat or lost it. A chat holds 20, its owner included. Until it is known to have worked, whom the call was for. */
      people: Type.Array(Name, { maxItems: 20 }),
      /** The teams an invitation named that brought any of them. */
      teams: maybe(Type.Array(Name, { minItems: 1, maxItems: 20 })),
    },
    strict,
  ),
  // A file a custom app made.
  Type.Object(
    {
      ...Report,
      part: Type.Literal("app"),
      subject: ExportSubject,
      variant: Type.Enum(["draft", "published"]),
    },
    strict,
  ),
  Type.Object(
    {
      ...Report,
      part: Type.Literal("card"),
      subject: ExportSubject,
      variant: Type.Enum(["draft", "published"]),
      reportedRevision: BundleRevision,
    },
    strict,
  ),
  Type.Object(
    {
      ...Report,
      part: Type.Literal("answer"),
      conversation: Reference,
      call: Reference,
      reportedRevision: Type.Optional(BundleRevision),
    },
    strict,
  ),
]);
export type AuditMetadata = Static<typeof AuditMetadata>;

export const AuditBase = Type.Object(
  {
    operation: Type.String(),
    command: Type.String(),
    person: Type.String(),
    surface: Type.Enum(["cli", "web", "chat", "schedule", "mcp", "sandbox", "work"]),
    at: Type.String(),
    /** Null until it ends. Then the same words as the rest of the log (jobs/schema.ts). */
    outcome: Type.Union([Type.Enum(["done", "failed", "stopped", "unknown"]), Type.Null()]),
    finished: Type.Union([Type.String(), Type.Null()]),
    /** The operation of the yes that let it go ahead, where a person was asked. */
    approval: Type.Optional(Type.String()),
    /** For a decision, the work it was about, which run.get reads and a note can cite. */
    run: Type.Optional(Type.String()),
  },
  strict,
);
// Unreadable is a read-side marker only, never an authorization a caller can supply.
export const AuditAction = Type.Object(
  {
    ...AuditBase.properties,
    metadata: Type.Optional(Type.Union([AuditMetadata, Type.Literal("unreadable")])),
  },
  strict,
);
export type AuditAction = Static<typeof AuditAction>;
type Authorization = Omit<Static<typeof AuditBase>, "finished" | "outcome" | "approval" | "run"> & {
  metadata?: AuditMetadata;
  /** The work that carries it out. */
  partOf?: string | undefined;
};
type Outcome = NonNullable<AuditAction["outcome"]>;

/** A change in another tool, before it is sent. */
export type NewChange = Pick<
  OutsideChange,
  "id" | "at" | "person" | "function" | "connection" | "service"
> & {
  readonly request: string;
  readonly surface: AuditAction["surface"];
  /** The operation of the command that makes it. */
  readonly partOf?: string | undefined;
};

/** One command, change or piece of work in the log, as a note cites it. */
export const Entry = Type.Object({
  id: Type.String(),
  task: Type.String(),
  person: Type.String(),
  /** Who started it, which for work can be someone else. */
  by: Type.Union([Type.String(), Type.Null()]),
  at: Type.String(),
  /** Who said yes to it, where a person was asked. */
  approvedBy: Type.Union([Type.String(), Type.Null()]),
});
export type Entry = Static<typeof Entry>;

/** What came of a change, once the tool answered. */
export type ChangeEnd = Pick<OutsideChange, "state" | "status" | "answer">;

export const AuditPage = Type.Object(
  {
    before: Type.Optional(
      Type.Object(
        { at: Type.String({ maxLength: 32 }), operation: Type.String({ maxLength: 80 }) },
        strict,
      ),
    ),
  },
  strict,
);
type Page = Static<typeof AuditPage>;
export const PAGE_SIZE = 100;

/** How long a write may take, waits for a connection or a lock included. */
interface AuditLimit {
  readonly timeoutMs: number;
}

export interface AuditStore {
  /** One atomic insert. False for every replay, even while the first caller is running. */
  readonly authorize: (action: Authorization, limit?: AuditLimit) => Promise<boolean>;
  /** Details known only once the action ran replace the ones reserved with it. */
  readonly finish: (
    operation: string,
    outcome: Outcome,
    finished: string,
    metadata?: AuditMetadata,
    limit?: AuditLimit,
  ) => Promise<void>;
  readonly list: (page: Page) => Promise<AuditAction[]>;
  /** The entries with these IDs that there are. Whoever asks decides who may see them. */
  readonly entries: (ids: readonly string[]) => Promise<Entry[]>;
  /** Written down before it is sent, so one that is cut off is never lost. */
  readonly addChange: (change: NewChange) => Promise<void>;
  readonly endChange: (id: string, at: string, end: ChangeEnd) => Promise<void>;
  /** Changes in other tools, the newest first, for one connection or all of them. */
  readonly changes: (filter: {
    readonly connection?: string | undefined;
    readonly limit: number;
  }) => Promise<OutsideChange[]>;
  /** Clears what was sent to other tools, and what they said, before this instant. The rest stays. */
  readonly clearChanges: (before: string) => Promise<number>;
}

/** An audit write that failed for a change that went ahead. It names no person, input or cause. */
export interface AuditLoss {
  readonly command: string;
  readonly stage: "start" | "outcome";
}

/** Who acts, and where. Only a checked sign-in may supply the person. */
export interface Place extends Pick<CallContext, "now"> {
  readonly person: Pick<CallContext["person"], "email">;
  readonly surface: Pick<CallContext["surface"], "name">;
  readonly audit?: AuditStore | undefined;
  readonly operationId?: string | undefined;
  readonly partOf?: string | undefined;
  readonly reportAuditLoss?: ((loss: AuditLoss) => void) | undefined;
}

export type FinishAudit = (outcome: Outcome, metadata?: AuditMetadata) => Promise<void>;

/** Finishes one reserved action, and names it so a record of its effect can point back to it. */
export type Authorized = FinishAudit & { readonly operation: string };

export function auditOf({ audit }: Pick<Place, "audit">): AuditStore {
  return required(
    audit,
    "This action needs the audit log, which is kept in Dipper's database. Connect the database, or check that it is running, and try again.",
  );
}

/** How long each write may take when the action can't go ahead without it. */
const WRITE_MS = 5000;

/** How long a removal waits for the audit in all, before and after it. */
const REMOVAL_MS = 2000;

/** What is left of an action's wait for the audit. The action's own work takes nothing from it. */
export interface AuditWait {
  leftMs: number;
}

export const removalWait = (): AuditWait => ({ leftMs: REMOVAL_MS });

/** Gives the wait back in full, for an edit that turns out to give access. */
export const extendWait = (wait: AuditWait): void => {
  wait.leftMs = WRITE_MS;
};

/** Stops waiting on time even when the store never answers, whatever it does with the limit. */
async function answered<T>(wait: AuditWait, ask: (limit: AuditLimit) => Promise<T>): Promise<T> {
  const asked = performance.now();
  const timeoutMs = Math.ceil(wait.leftMs);
  if (timeoutMs <= 0) {
    throw new Error("No time is left for the audit.");
  }
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    late.reject(new Error("The audit didn't answer in time."));
  }, timeoutMs);
  try {
    return await Promise.race([ask({ timeoutMs }), late.promise]);
  } finally {
    clearTimeout(timer);
    wait.leftMs -= performance.now() - asked;
  }
}

/** Only the host can supply a retry key. Don't retain its raw value or derive it from content:
 * two intentional, identical requests are two actions. Never substitute usage correlation IDs. */
export async function authorize(
  command: string,
  context: Place,
  metadata?: AuditMetadata,
  wait?: AuditWait,
): Promise<Authorized> {
  const store = auditOf(context);
  const person = personOf(context);
  const operation = createHash("sha256")
    .update(JSON.stringify([person, context.operationId ?? randomUUID()]))
    .digest("hex");
  const action = {
    operation,
    command,
    person,
    surface: context.surface.name,
    at: context.now().toISOString(),
    partOf: context.partOf,
    ...(metadata === undefined ? {} : { metadata }),
  };
  const start = wait ?? { leftMs: WRITE_MS };
  let fresh: boolean;
  try {
    fresh = await answered(start, async (limit) => store.authorize(action, limit));
  } catch {
    throw new CommandError("upstream", "The audit log is unavailable. The action did not start.");
  }
  if (!fresh) {
    throw new CommandError(
      "conflict",
      "This operation was already authorized. Check its outcome before doing anything else.",
    );
  }
  const finish: FinishAudit = async (outcome, details) => {
    try {
      const finished = context.now().toISOString();
      await answered(wait ?? { leftMs: WRITE_MS }, async (limit) =>
        store.finish(operation, outcome, finished, details, limit),
      );
    } catch {
      throw new CommandError(
        "unsure",
        "The outcome could not be recorded. The action may have happened. Check before trying again.",
      );
    }
  };
  return Object.assign(finish, { operation });
}

/**
 * For a change that only takes access away. An audit that can't be written, or isn't in time, is
 * reported and never stops it, since a leaked credential must still be revocable. A replay is
 * refused as usual.
 */
export async function authorizeRemoval(
  command: string,
  context: Place,
  metadata?: AuditMetadata,
): Promise<FinishAudit & Partial<Authorized>> {
  let finish: Authorized;
  try {
    finish = await authorize(command, context, metadata, removalWait());
  } catch (error) {
    if (error instanceof CommandError && error.code === "conflict") {
      throw error;
    }
    context.reportAuditLoss?.({ command, stage: "start" });
    return async () => Promise.resolve();
  }
  const settle: FinishAudit = async (...outcome) => {
    try {
      await finish(...outcome);
    } catch {
      context.reportAuditLoss?.({ command, stage: "outcome" });
    }
  };
  return Object.assign(settle, { operation: finish.operation });
}

/** A failure describes the command, never a promise that its effects were rolled back. */
export async function attempt<T>(finish: FinishAudit, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    await finish(error instanceof CommandError && error.code !== "unsure" ? "failed" : "unknown");
    throw error;
  }
}

const entryOf = (action: AuditAction | undefined): Entry[] => {
  if (action === undefined) {
    return [];
  }
  const { operation: id, command, person, at } = action;
  return [{ id, task: `command:${command}`, person, by: person, at, approvedBy: null }];
};

/** For isolated tests only. It holds no decisions about work, which are in the database's log. */
export function memoryAudit(): AuditStore {
  const rows = new Map<string, AuditAction>();
  let sent: OutsideChange[] = [];
  return {
    authorize: async ({ partOf: _, ...action }) => {
      if (rows.has(action.operation)) {
        return Promise.resolve(false);
      }
      rows.set(action.operation, { ...action, outcome: null, finished: null });
      return Promise.resolve(true);
    },
    finish: async (operation, outcome, finished, metadata) => {
      const row = rows.get(operation);
      if (row?.outcome === null) {
        const details = metadata === undefined ? {} : { metadata };
        rows.set(operation, { ...row, outcome, finished, ...details });
      }
      return Promise.resolve();
    },
    list: async ({ before }) =>
      Promise.resolve(
        [...rows.values()]
          .filter(
            (row) =>
              before === undefined ||
              row.at < before.at ||
              (row.at === before.at && row.operation < before.operation),
          )
          .toSorted((a, b) => b.at.localeCompare(a.at) || b.operation.localeCompare(a.operation))
          .slice(0, PAGE_SIZE),
      ),
    entries: async (ids) => Promise.resolve(ids.flatMap((id) => entryOf(rows.get(id)))),
    addChange: async ({ surface: _, partOf: _by, ...added }) => {
      sent = [{ ...added, state: "unknown", status: null, answer: null }, ...sent];
      return Promise.resolve();
    },
    endChange: async (id, _at, end) => {
      sent = sent.map((each) => (each.id === id ? { ...each, ...end } : each));
      return Promise.resolve();
    },
    changes: async ({ connection, limit }) =>
      Promise.resolve(
        sent
          .filter((each) => connection === undefined || each.connection === connection)
          .slice(0, limit),
      ),
    clearChanges: async (before) => {
      const old = sent.filter(({ at, request }) => at < before && request !== null);
      sent = sent.map((each) =>
        old.includes(each) ? { ...each, request: null, answer: null } : each,
      );
      return Promise.resolve(old.length);
    },
  };
}
