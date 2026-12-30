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
// draft or established that an answer is a permission decision. The chat ones wait until the agent
// knows who gets or loses the chat. Deleting a chat nobody was invited to never reserves.
const DEFERRED = new Set([
  "export.browser",
  "conversation.answer",
  "conversation.invite",
  "conversation.person.remove",
  "conversation.leave",
  "conversation.remove",
  "function.draft",
  // Its own run records it, as it asks for its first change (function-apply.ts).
  "function.apply",
  "app.component.share",
  "app.edit",
  "app.custom.edit",
  "app.draft.undo",
  "app.add_answer",
  "app.discard",
]);
const PRIVATE = new Set([
  // Creating a private draft, offline checks and sandbox calls (children pass through
  // the registry). The command's draft flag alone does not guarantee privacy.
  "app.create",
  "app.copy",
  "app.custom.create",
  "source.pipe.test",
  "skill.create",
  "skill.copy",
  "code.run",
  // Drafts only their author reads. Publishing one is audited.
  "note.create",
  "note.revise",
  // Personal state and conversations. Inviting, removing people, leaving and deleting a
  // shared chat are audited. Changes to approval settings still need audit.
  "app.custom.pref.set",
  "pin.add",
  "pin.remove",
  "inbox.mark",
  "inbox.discuss",
  "home.layout.edit",
  "home.set",
  "pulse.set",
  "person.fluency.set",
  "discovery.consent.set",
  "discovery.dismiss",
  "memory.learn",
  "memory.edit",
  "memory.undo",
  "memory.forget",
  "memory.block.remove",
  "conversation.create",
  "conversation.send",
  "conversation.withdraw",
  "conversation.stop",
  "conversation.read",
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

function needsAudit({ name, effects }: Effect, input: unknown, context: Place): boolean {
  if (effects === "external") {
    return true;
  }
  if (effects === "read") {
    return EXPORTS.has(name);
  }
  // The kernel adds these decisions to the same log, together with what they change.
  if (context.audit !== undefined && (name === "run.answer" || name === "run.settle")) {
    return false;
  }
  if (name === "analysis.run") {
    return !analysisDraft(input);
  }
  return !PRIVATE.has(name);
}

// Discarding other kinds may stop external checks before touching the draft itself.
function deferredFor(name: string, input: unknown): boolean {
  if (name !== "draft.discard") {
    return DEFERRED.has(name);
  }
  return (
    typeof input === "object" &&
    input !== null &&
    "kind" in input &&
    (input.kind === "function" || input.kind === "component")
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
  if (!needsAudit(command, input, context)) {
    return undefined;
  }
  // Only a request whose work never started lacks a line of the kernel's, so that one waits too.
  const deferred =
    deferredFor(command.name, input) ||
    (command.name === "inbox.answer" && context.audit !== undefined);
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
