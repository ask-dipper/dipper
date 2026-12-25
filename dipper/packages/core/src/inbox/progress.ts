// What a request looks like now. The thread keeps what was asked and that it was answered; the run
// it allowed says how that went, so nothing here has to be kept up to date.
import { isAsking, type Line, type Run } from "../kernel/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import type { InboxRequest } from "./content.ts";
import { receiptOf, receiptsOf } from "./task.ts";

const UNCERTAIN =
  "Approved. It may have run. Check the result before taking further action. Dipper won’t retry.";
const NO_MORE = "No later commands ran.";

type Standing = Pick<InboxRequest, "state"> & Partial<InboxRequest>;

/** A run that asks is waiting for this answer, again if what it would do has changed. */
function asking(request: InboxRequest, { question, person }: Run): Standing {
  // A question that others may answer stays with whoever this thread asks.
  const to = question?.by === undefined ? person : request.to;
  if (question === null || question.target === request.target) {
    return { state: request.state === "changed" ? "changed" : "pending", to };
  }
  return {
    ...{ to, state: "changed", description: question.words, target: question.target },
    result: "The target changed. Review it again before allowing.",
  };
}

/** What a run that is done says: its last receipt, or that a person looked and it had run. */
function finished(request: InboxRequest, run: Run): Standing {
  const last = receiptOf(run.result);
  if (last !== undefined) {
    return { state: "succeeded", result: last };
  }
  if (request.commands === undefined) {
    return { state: "succeeded", result: "It ran." };
  }
  const more = receiptsOf(run.memo).length + 1 < request.commands.length;
  return {
    state: "succeeded",
    result: ["Checked: it ran.", ...(more ? [NO_MORE] : [])].join("\n"),
  };
}

const lost = (id: string): string =>
  `The person who allowed it can no longer run it. An admin can take it over with run.take_over, or cancel it with run.cancel: ${id}.`;

/** What a run that no longer asks says last, or undefined while it is still going. */
function latest(request: InboxRequest, run: Run): Standing | undefined {
  if (run.stuck) {
    return { state: "stuck", result: lost(run.id) };
  }
  const ends: Partial<Record<Run["state"], Standing>> = {
    done: finished(request, run),
    failed: { state: "failed", result: run.error ?? NO_MORE },
    unknown: { state: "uncertain", result: UNCERTAIN },
    stopped: { state: "stopped", result: NO_MORE },
  };
  return ends[run.state];
}

/** How the work is going, after the receipt of each command that has run. */
function standing(request: InboxRequest, run: Run): Standing {
  if (isAsking(run)) {
    return asking(request, run);
  }
  const now = latest(request, run);
  return now === undefined
    ? { state: "allowed" }
    : { ...now, result: [...receiptsOf(run.memo), now.result].join("\n") };
}

const ENDS = new Map<Line["what"], InboxRequest["state"]>([
  ["done", "succeeded"],
  ["failed", "failed"],
  ["unknown", "uncertain"],
  ["stopped", "stopped"],
]);

/** How it ended, from the log, which stays after its run is deleted. */
function fromLog(lines: readonly Line[]): Standing | undefined {
  for (const { what, outcome, error } of lines.toReversed()) {
    const state = what === "settled" && error === null ? "succeeded" : ENDS.get(what);
    if (state !== undefined || what === "settled") {
      return { state: state ?? "failed", ...(outcome === null ? {} : { result: outcome }) };
    }
  }
  return undefined;
}

const OPEN: readonly InboxRequest["state"][] = ["pending", "changed", "allowed"];

/** The request as it stands now, from its run where it has one. */
export async function asItStands(
  work: Pick<WorkStore, "read" | "lines"> | undefined,
  request: InboxRequest,
): Promise<InboxRequest> {
  if (request.run === undefined || work === undefined || !OPEN.includes(request.state)) {
    return request;
  }
  const run = await work.read(request.run);
  const now = run === undefined ? fromLog(await work.lines(request.run)) : standing(request, run);
  return { ...request, ...now };
}
