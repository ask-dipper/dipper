// Contract-term, workspace-wide action log. Not a usage feed: neither private reading nor
// request/attempt identifiers go here. An authorization without an outcome means UNKNOWN,
// including across a crash. It never expires into permission to try the effect again.
import { createHash, randomUUID } from "node:crypto";
import Type, { type Static } from "typebox";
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
const Names = Type.Optional(Type.Array(Type.String()));
/** One op of access.edit, without the descriptions people write. */
export const AccountChange = Type.Object(
  {
    op: Type.String({ pattern: "^(person|group|scope)[.][a-z_]+$" }),
    email: Type.Optional(Type.String()),
    role: Type.Optional(Type.Enum(["viewer", "editor", "developer"])),
    admin: Type.Optional(Type.Boolean()),
    people: Names,
    group: Type.Optional(Type.String()),
    groups: Names,
    scope: Type.Optional(Type.String()),
    scopes: Names,
    to: Type.Optional(Type.String()),
  },
  strict,
);
export type AccountChange = Static<typeof AccountChange>;
export const AuditMetadata = Type.Union([
  GrantDetails,
  Type.Object({ grant: Type.Literal("account"), changes: Type.Array(AccountChange) }, strict),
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

export interface AuditStore {
  /** One atomic insert. False for every replay, even while the first caller is running. */
  readonly authorize: (action: Authorization) => Promise<boolean>;
  /** Details known only once the action ran replace the ones reserved with it. */
  readonly finish: (
    operation: string,
    outcome: Outcome,
    finished: string,
    metadata?: AuditMetadata,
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

/** Only the host can supply a retry key. Don't retain its raw value or derive it from content:
 * two intentional, identical requests are two actions. Never substitute usage correlation IDs. */
export async function authorize(
  command: string,
  context: Place,
  metadata?: AuditMetadata,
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
  let fresh: boolean;
  try {
    fresh = await store.authorize(action);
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
      await store.finish(operation, outcome, context.now().toISOString(), details);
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
 * For a change that only takes access away. An audit that can't be written is reported and never
 * stops it, since a leaked credential must still be revocable. A replay is refused as usual.
 */
export async function authorizeRemoval(
  command: string,
  context: Place,
  metadata?: AuditMetadata,
): Promise<FinishAudit & Partial<Authorized>> {
  let finish: Authorized;
  try {
    finish = await authorize(command, context, metadata);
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
