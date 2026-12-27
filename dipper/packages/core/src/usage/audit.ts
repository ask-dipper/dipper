// Contract-term, workspace-wide action log. Not a usage feed: neither private reading nor
// request/attempt identifiers go here. An authorization without an outcome means UNKNOWN,
// including across a crash. It never expires into permission to try the effect again.
import { createHash, randomUUID } from "node:crypto";
import Type, { type Static, type TProperties } from "typebox";
import { GrantDetails } from "../access/grants.ts";
import { personOf } from "../access/person.ts";
import type { CallContext } from "../calls/caller.ts";
import { CommandError, required } from "../errors.ts";
import { SubjectId } from "../repo/subject.ts";
import { strict } from "../strict.ts";

// Only the command constructs metadata, after checking access. Never persist its raw input.
export const BundleRevision = Type.String({ pattern: "^[0-9a-f]{64}$" });
const Report = {
  format: Type.Literal("csv"),
  verifiedSession: Type.Boolean(),
  reportedRows: Type.Integer({ minimum: 0, maximum: 20_000 }),
};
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
  Type.Object(
    {
      ...Report,
      part: Type.Literal("card"),
      subject: Type.Union([
        Type.Object({ kind: Type.Enum(["app", "analysis"]), id: SubjectId }, strict),
        Type.Null(),
      ]),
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
    outcome: Type.Enum(["authorized", "succeeded", "failed", "aborted", "unknown"]),
    finished: Type.Union([Type.String(), Type.Null()]),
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
type Authorization = Omit<Static<typeof AuditBase>, "finished" | "outcome"> & {
  metadata?: AuditMetadata;
};
type Outcome = Exclude<AuditAction["outcome"], "authorized">;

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
export interface AuditLimit {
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
  /** The kernel commits the decision and its log line atomically in this same database. */
  readonly includesWorkDecisions?: true;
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
  readonly reportAuditLoss?: ((loss: AuditLoss) => void) | undefined;
}

export type FinishAudit = (outcome: Outcome, metadata?: AuditMetadata) => Promise<void>;

/** Finishes one reserved action, and names it so a record of its effect can point back to it. */
export type Authorized = FinishAudit & { readonly operation: string };

export function auditOf({ audit }: Pick<Place, "audit">): AuditStore {
  return required(
    audit,
    "This action needs a durable audit log. Check the workspace database. Without a database, set DIPPER_DATA_DIR to a private directory outside the client repo and restart Dipper.",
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
    ...(metadata === undefined ? {} : { metadata }),
  };
  const start = wait ?? { leftMs: WRITE_MS };
  let fresh: boolean;
  try {
    fresh = await answered(start, async (limit) => store.authorize(action, limit));
    // No timer fires while SQLite works, so an answer can come back too late.
    if (start.leftMs < 0) {
      throw new Error("The audit answered too late.");
    }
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

/** For isolated tests only. */
export function memoryAudit(): AuditStore {
  const rows = new Map<string, AuditAction>();
  return {
    authorize: async (action) => {
      if (rows.has(action.operation)) {
        return Promise.resolve(false);
      }
      rows.set(action.operation, { ...action, outcome: "authorized", finished: null });
      return Promise.resolve(true);
    },
    finish: async (operation, outcome, finished, metadata) => {
      const row = rows.get(operation);
      if (row?.outcome === "authorized") {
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
  };
}
