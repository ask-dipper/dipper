import type { Command, Envelope } from "../calls/command.ts";
import {
  attempt,
  authorize,
  type AuditMetadata,
  type Authorized,
  type FinishAudit,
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
]);
// Defer until the command has checked the export reference, locked the relevant
// draft or established that an answer is a permission decision.
const DEFERRED = new Set([
  "export.browser",
  "conversation.answer",
  "function.draft",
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
  // Personal state and conversations. Inviting, removing and leaving are audited. Changes to approval settings still need audit.
  "app.custom.pref.set",
  "pin.add",
  "pin.remove",
  "inbox.mark",
  "inbox.discuss",
  "home.layout.edit",
  "home.greeting.mark",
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

type Place = Parameters<typeof authorize>[1];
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
  if (context.audit?.includesWorkDecisions && (name === "run.answer" || name === "run.settle")) {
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
  readonly execute: (run: () => Promise<Envelope>) => Promise<Envelope>;
}

/** Reserve once, even if a commit is retried. Report the outcome of the whole command. */
export function auditGuard(command: Effect, input: unknown, context: Place): Guard | undefined {
  if (!needsAudit(command, input, context)) {
    return undefined;
  }
  // Inbox can close a request whose work never started. Only that case lacks a
  // decision in the durable work log. Standalone callers always reserve up front.
  const deferred =
    deferredFor(command.name, input) ||
    (command.name === "inbox.answer" && context.audit?.includesWorkDecisions === true);
  let finish: Authorized | undefined;
  const start = async (metadata?: AuditMetadata): Promise<void> => {
    finish ??= await authorize(command.name, context, metadata);
  };
  const close: FinishAudit = async (outcome) => finish?.(outcome);
  return {
    beforeEffect: deferred ? start : undefined,
    operation: () => finish?.operation,
    execute: async (run: () => Promise<Envelope>) => {
      if (!deferred) {
        await start();
      }
      const result = await attempt(close, run);
      await close(result.ok ? "succeeded" : "failed");
      return result;
    },
  };
}
