// The action audit for access given and ended through Better Auth's own routes, which are no
// commands: allowing an app or a CLI, declining one, an app giving up its access, and
// `dipper logout` (concept/measurement.md#access-grants).
//
// Better Auth can't undo an approval in a hook that runs after it. So a hook before it reserves the
// record, and refuses the approval when it can't. Only a later hook that has seen the approval
// finishes the record. A crash or a failure in between leaves it unfinished.
import { AsyncLocalStorage } from "node:async_hooks";
import {
  authorizeAction,
  authorizeRemoval,
  CommandError,
  type AuditLoss,
  type AuditStore,
  type AuditPlace as Place,
  type FinishAudit,
  type GrantDetails,
} from "@dipper/core";
import { APIError } from "better-auth/api";
import { log } from "./telemetry/log.ts";

/** Operators see which action lost its record, and never whose it was or why it failed. */
export function reportAuditLoss({ command, stage }: AuditLoss): void {
  log("error", "audit_write_failed", { command, stage });
}

interface Event {
  /** The email of a checked session or credential, never one from the request's body. */
  readonly person: string;
  readonly surface: "web" | "cli" | "mcp";
  /** Names the one thing decided or ended, so a repeat adds no second record. */
  readonly key: string;
  readonly details: GrantDetails;
}

interface Decision extends Event {
  readonly command: string;
  readonly allows: boolean;
}

export interface GrantAudit {
  /** Records the person's answer before Better Auth acts on it, or refuses it. */
  readonly decide: (decision: Decision) => Promise<void>;
  /** The second the answer was reserved in. The OAuth provider keeps times to the second. */
  readonly decidedAt: () => Date;
  /** Finishes the record, once the answer has taken effect. */
  readonly settle: (outcome: "succeeded" | "aborted", details?: GrantDetails) => Promise<void>;
  /** Records access that has already ended. A failure is reported, and undoes nothing. */
  readonly ended: (command: string, event: () => Promise<Event>) => Promise<void>;
  /** Answers one request, saying so when its approval couldn't be confirmed. */
  readonly answer: (reply: () => Promise<Response>) => Promise<Response>;
}

const UNCONFIRMED =
  "Dipper couldn't confirm this answer, and it may have gone through. Check your connected apps and sign-ins in Settings. Then start again from the app, or with dipper login.";

const isReplay = (error: unknown): boolean =>
  error instanceof CommandError && error.code === "conflict";

const refusal = (replay: boolean): APIError =>
  replay
    ? new APIError("CONFLICT", {
        error: "invalid_request",
        message:
          "This request was already answered. Start again from the app, or with dipper login.",
      })
    : new APIError("SERVICE_UNAVAILABLE", {
        error: "temporarily_unavailable",
        message: "Dipper couldn't record this approval, so it allowed nothing. Try again later.",
      });

/** The answer one request has reserved and not finished. */
interface Open {
  answer?:
    { readonly command: string; readonly at: Date; readonly finish: FinishAudit } | undefined;
}

const placeIn =
  (audit: AuditStore | undefined) =>
  ({ person, surface, key }: Event): Place => ({
    person: { email: person },
    surface: { name: surface },
    now: () => new Date(),
    audit,
    operationId: key,
    reportAuditLoss,
  });

/** Declining gives nothing away, so it goes ahead without a record. */
async function reserve(
  request: Open | undefined,
  { command, details, allows }: Decision,
  place: Place,
): Promise<void> {
  try {
    if (request === undefined) {
      throw new Error("An answer came from outside a request.");
    }
    const finish = await (allows ? authorizeAction : authorizeRemoval)(command, place, details);
    // Not before the wait for the record, or an approval given meanwhile would pass for this one.
    const at = new Date(Math.floor(Date.now() / 1000) * 1000);
    request.answer = { command, at, finish };
  } catch (error) {
    const replay = isReplay(error);
    if (!replay) {
      reportAuditLoss({ command, stage: "start" });
    }
    throw refusal(replay);
  }
}

export function grantAudit(audit: AuditStore | undefined): GrantAudit {
  const requests = new AsyncLocalStorage<Open>();
  const place = placeIn(audit);
  return {
    decide: async (decision) => reserve(requests.getStore(), decision, place(decision)),
    decidedAt: () => requests.getStore()?.answer?.at ?? new Date(),
    settle: async (outcome, details) => {
      const request = requests.getStore();
      if (request?.answer === undefined) {
        return;
      }
      const { command, finish } = request.answer;
      try {
        await finish(outcome, details);
        request.answer = undefined;
      } catch {
        // The record stays unfinished, and `answer` tells the person.
        reportAuditLoss({ command, stage: "outcome" });
      }
    },
    ended: async (command, event) => {
      try {
        const known = await event();
        const finish = await authorizeRemoval(command, place(known), known.details);
        await finish("succeeded");
      } catch (error) {
        if (!isReplay(error)) {
          reportAuditLoss({ command, stage: "start" });
        }
      }
    },
    answer: async (reply) => {
      const request: Open = {};
      const response = await requests.run(request, reply);
      return request.answer === undefined
        ? response
        : Response.json({ error: "server_error", message: UNCONFIRMED }, { status: 500 });
    },
  };
}
