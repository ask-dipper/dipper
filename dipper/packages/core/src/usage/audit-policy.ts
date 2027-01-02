import { fieldsOf } from "../json.ts";
import type { Command, Envelope } from "../calls/command.ts";
import { CommandError } from "../errors.ts";
import { accessDetails, mayOnlyRemove, revokes } from "./audit-access.ts";
import {
  attempt,
  authorize,
  authorizeRemoval,
  extendWait,
  removalWait,
  type AuditMetadata,
  type Authorized,
  type FinishAudit,
  type Place,
} from "./audit.ts";

// Effects, not roles or name suffixes, are the default. All external actions and all
// writes (including access, approvals and new commands) need audit unless listed here.
// Exports are reads for access and replay policy, but not for audit.
const EXPORTS = new Set([
  "export.app",
  "export.browser",
  "export.dataset",
  "answer.export",
  "conversation.answer.export",
  "warehouse.export",
]);
// Defer until the command has checked the export reference, locked the relevant
// draft or established that an answer is a permission decision.
const DEFERRED = new Set([
  "export.browser",
  "conversation.answer",
  "function.draft",
  // Its own run records it, as it asks for its first change (function-apply.ts).
  "function.apply",
  // As function.apply, before it leaves its result for the load (function-write.ts).
  "function.write",
  // A private draft's edit is recorded nowhere, and a saved deck's as it is saved (live-deck.ts).
  "app.edit",
  "app.copy",
  "app.custom.edit",
  "app.add_answer",
]);
const PRIVATE = new Set([
  // Offline checks and sandbox calls (children pass through the registry). The command's draft
  // flag alone does not guarantee privacy.
  "source.pipe.test",
  "code.run",
  // Personal state and conversations. Changes to approval settings still need audit.
  "app.custom.pref.set",
  "pin.add",
  "pin.remove",
  "inbox.mark",
  "app.slides.comments.seen",
  "home.layout.edit",
  "home.set",
  "person.fluency.set",
  "conversation.create",
  "conversation.send",
  "conversation.withdraw",
  "conversation.stop",
  "conversation.read",
  "conversation.remove",
  // Generation and refresh while reading. Never make inspection a feed of page draws.
  "app.summary",
  "home.mirror.refresh",
  // Database bootstrap has to be runnable before the audit table exists.
  "stack.migrate",
]);

type Effect = Pick<Command, "name" | "effects">;

function analysisDraft(input: unknown): boolean {
  return typeof input === "object" && input !== null && "draft" in input && input.draft === true;
}

/** A new skill is only its owner's. Changing one can change it for others. */
function newSkill(input: unknown): boolean {
  return typeof input === "object" && input !== null && !("version" in input);
}

function needsAudit({ name, effects }: Effect, input: unknown): boolean {
  if (effects === "external") {
    return true;
  }
  if (effects === "read") {
    return EXPORTS.has(name);
  }
  if (name === "analysis.run") {
    return !analysisDraft(input);
  }
  if (name === "app.create") {
    // A new spreadsheet or deck is saved at once. Every other kind starts as a private draft.
    return ["spreadsheet", "slides"].includes(String(fieldsOf(input).get("kind")));
  }
  if (name === "skill.save") {
    return !newSkill(input);
  }
  return !PRIVATE.has(name);
}

// An app's and a function's are reserved once the draft is open. Discarding another kind may stop
// external checks before it touches the draft.
function deferredFor(name: string, input: unknown): boolean {
  const kind = fieldsOf(input).get("kind");
  return (
    DEFERRED.has(name) ||
    (name === "draft.discard" && (kind === "function" || kind === "app")) ||
    (name === "draft.undo" && kind === "app")
  );
}

interface Guard {
  readonly beforeEffect: ((metadata?: AuditMetadata) => Promise<void>) | undefined;
  /** The reserved operation, once there is one. */
  readonly operation: () => string | undefined;
  readonly confirmRemoval: (narrows: boolean) => void;
  /** Replaces the reserved details with what the command learned. */
  readonly details: (metadata: AuditMetadata) => void;
  readonly execute: (run: () => Promise<Envelope>) => Promise<Envelope>;
}

const REMOVE_ALONE =
  "Removing people, lowering a role, or taking away admin, groups or scopes still goes through in an access.edit of its own.";

/** A reserved call: how to finish it, and how access.edit says whether it only takes access away. */
interface Reserved {
  readonly finish: FinishAudit;
  readonly operation?: string | undefined;
  readonly confirmRemoval?: (narrows: boolean) => void;
}

/**
 * Reserves an access.edit. When the audit is out, an edit that may only take access away gets as
 * far as confirmRemoval, which access.edit calls under its lock, before it writes anything.
 */
async function reserveEdit(
  input: unknown,
  context: Place,
  details: AuditMetadata | undefined,
): Promise<Reserved> {
  const command = "access.edit";
  let authorized: Authorized | undefined;
  let refused: CommandError | undefined;
  let removes = false;
  const mayRemove = mayOnlyRemove(input);
  const wait = mayRemove ? removalWait() : undefined;
  try {
    authorized = await authorize(command, context, details, wait);
  } catch (error) {
    if (!(error instanceof CommandError) || error.code === "conflict") {
      throw error;
    }
    refused = new CommandError(error.code, `${error.message} ${REMOVE_ALONE}`);
    if (!mayRemove) {
      throw refused;
    }
  }
  return {
    operation: authorized?.operation,
    confirmRemoval: (narrows) => {
      removes = narrows;
      if (!narrows && wait !== undefined) {
        extendWait(wait);
      }
      if (refused !== undefined) {
        if (!narrows) {
          throw refused;
        }
        context.reportAuditLoss?.({ command, stage: "start" });
      }
    },
    finish: async (...outcome) => {
      try {
        await authorized?.(...outcome);
      } catch (error) {
        if (!removes) {
          throw error;
        }
        context.reportAuditLoss?.({ command, stage: "outcome" });
      }
    },
  };
}

/** Reserves the call. Only one that takes access away can go ahead without a record. */
async function reserve(
  command: string,
  input: unknown,
  { context, metadata }: { readonly context: Place; readonly metadata: AuditMetadata | undefined },
): Promise<Reserved> {
  const details = metadata ?? accessDetails(command, input);
  if (command === "access.edit") {
    return reserveEdit(input, context, details);
  }
  const finish = await (revokes(command) ? authorizeRemoval : authorize)(command, context, details);
  return { finish, operation: finish.operation };
}

/** Reserve once, even if a commit is retried. Report the outcome of the whole command. */
export function auditGuard(command: Effect, input: unknown, context: Place): Guard | undefined {
  if (!needsAudit(command, input)) {
    return undefined;
  }
  const deferred = deferredFor(command.name, input);
  let reserved: Reserved | undefined;
  let learned: AuditMetadata | undefined;
  const start = async (metadata?: AuditMetadata): Promise<void> => {
    reserved ??= await reserve(command.name, input, { context, metadata });
  };
  const close: FinishAudit = async (outcome) => reserved?.finish(outcome, learned);
  return {
    beforeEffect: deferred ? start : undefined,
    operation: () => reserved?.operation,
    confirmRemoval: (narrows) => reserved?.confirmRemoval?.(narrows),
    details: (metadata) => {
      learned = metadata;
    },
    execute: async (run: () => Promise<Envelope>) => {
      if (!deferred) {
        await start();
      }
      const result = await attempt(close, run);
      await close(result.ok ? "done" : "failed");
      return result;
    },
  };
}
