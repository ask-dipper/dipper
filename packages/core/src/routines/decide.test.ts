import { describe, expect, it } from "bun:test";
import { decideRoutinePause } from "./decide.ts";
import type { RoutineRun } from "./schema.ts";

// Historical runs must still count toward a pause after the agent is upgraded.
const BUSY_SKIP_ERROR = "Skipped while the conversation is busy.";
const WAITING_QUESTION_ERROR = "Skipped while waiting on an open confirmation or question.";
const WAITING_FOLLOWED_ERROR = "Skipped while waiting on a followed run.";

const UPDATED = "2026-11-10T00:00:00.000Z";
const run = (
  at: string,
  outcome: RoutineRun["outcome"],
  error: string | null = outcome === "failed" ? "Boom" : null,
): RoutineRun => ({
  at,
  outcome,
  summary: outcome === "ran" || outcome === "quiet" ? "Summary" : null,
  error,
  conversation: "conv-1",
  costUsd: null,
});

describe("decideRoutinePause", () => {
  it("pauses intraday routines only on the 3rd consecutive failure", () => {
    const routine = { updatedAt: UPDATED };
    const f1 = run("2026-11-18T14:00:00.000Z", "failed");
    const f2 = run("2026-11-18T15:00:00.000Z", "failed");
    const f3 = run("2026-11-18T16:00:00.000Z", "failed", "Upstream 502");

    expect(
      decideRoutinePause({
        routine,
        history: [],
        run: f1,
        at: new Date(f1.at),
        intraday: true,
        fatal: false,
      }),
    ).toBeUndefined();
    expect(
      decideRoutinePause({
        routine,
        history: [f1],
        run: f2,
        at: new Date(f2.at),
        intraday: true,
        fatal: false,
      }),
    ).toBeUndefined();
    expect(
      decideRoutinePause({
        routine,
        history: [f2, f1],
        run: f3,
        at: new Date(f3.at),
        intraday: true,
        fatal: false,
      }),
    ).toEqual({
      reason: "Failed 3 times in a row. Last error: Upstream 502",
      postNote: true,
    });
  });

  it("pauses daily or slower routines on the 2nd consecutive failure", () => {
    const routine = { updatedAt: UPDATED };
    const f1 = run("2026-11-18T14:00:00.000Z", "failed");
    const f2 = run("2026-11-19T14:00:00.000Z", "failed", "Timeout");

    expect(
      decideRoutinePause({
        routine,
        history: [],
        run: f1,
        at: new Date(f1.at),
        intraday: false,
        fatal: false,
      }),
    ).toBeUndefined();
    expect(
      decideRoutinePause({
        routine,
        history: [run(f2.at, "waiting"), f1],
        run: f2,
        at: new Date(f2.at),
        intraday: false,
        fatal: false,
      }),
    ).toEqual({
      reason: "Failed 2 times in a row. Last error: Timeout",
      postNote: true,
    });
  });

  it("ignores skipped runs in a failure streak, while ran or quiet runs reset streaks", () => {
    const routine = { updatedAt: UPDATED };
    const f1 = run("2026-11-18T14:00:00.000Z", "failed");
    const skip = run("2026-11-18T15:00:00.000Z", "skipped", BUSY_SKIP_ERROR);
    const f2 = run("2026-11-18T16:00:00.000Z", "failed", "Last error");
    const quiet = run("2026-11-18T15:30:00.000Z", "quiet");

    expect(
      decideRoutinePause({
        routine,
        history: [skip, f1],
        run: f2,
        at: new Date(f2.at),
        intraday: false,
        fatal: false,
      }),
    ).toMatchObject({ postNote: true });

    expect(
      decideRoutinePause({
        routine,
        history: [quiet, f1],
        run: f2,
        at: new Date(f2.at),
        intraday: false,
        fatal: false,
      }),
    ).toBeUndefined();
  });

  it("pauses after 7 days of waiting skips or mixed failure/waiting streaks", () => {
    const routine = { updatedAt: UPDATED };
    const w1 = run("2026-11-11T14:00:00.000Z", "skipped", WAITING_QUESTION_ERROR);
    const wMid = run("2026-11-15T14:00:00.000Z", "skipped", WAITING_FOLLOWED_ERROR);
    const wTooEarly = run("2026-11-18T13:59:59.000Z", "skipped", BUSY_SKIP_ERROR);
    const w7d = run("2026-11-18T14:00:00.000Z", "skipped", WAITING_QUESTION_ERROR);

    expect(
      decideRoutinePause({
        routine,
        history: [wMid, w1],
        run: wTooEarly,
        at: new Date(wTooEarly.at),
        intraday: false,
        fatal: false,
      }),
    ).toBeUndefined();
    expect(
      decideRoutinePause({
        routine,
        history: [wMid, w1],
        run: w7d,
        at: new Date(w7d.at),
        intraday: false,
        fatal: false,
      }),
    ).toEqual({
      reason: "Paused after 7 days while waiting on an open confirmation or active run.",
      postNote: true,
    });

    const fOld = run("2026-11-11T14:00:00.000Z", "failed", "Flaky");
    expect(
      decideRoutinePause({
        routine,
        history: [wMid, fOld],
        run: w7d,
        at: new Date(w7d.at),
        intraday: true,
        fatal: false,
      }),
    ).toEqual({
      reason: "Paused after 7 days of consecutive failures or waiting runs.",
      postNote: true,
    });
  });

  it("never triggers 7-day backoff for ceiling skips or runs before updatedAt, and pauses silently when fatal", () => {
    const routine = { updatedAt: "2026-11-18T15:00:00.000Z" };
    const ceilingOld = run(
      "2026-11-10T14:00:00.000Z",
      "skipped",
      "The workspace has reached its ceiling.",
    );
    const ceilingNew = run(
      "2026-11-18T16:00:00.000Z",
      "skipped",
      "The workspace has reached its ceiling.",
    );
    expect(
      decideRoutinePause({
        routine: { updatedAt: "2026-11-10T00:00:00.000Z" },
        history: [ceilingOld],
        run: ceilingNew,
        at: new Date(ceilingNew.at),
        intraday: false,
        fatal: false,
      }),
    ).toBeUndefined();

    const oldFail = run("2026-11-18T14:00:00.000Z", "failed");
    const newFail = run("2026-11-18T16:00:00.000Z", "failed");
    expect(
      decideRoutinePause({
        routine,
        history: [oldFail],
        run: newFail,
        at: new Date(newFail.at),
        intraday: false,
        fatal: false,
      }),
    ).toBeUndefined();

    const fatalFail = run("2026-11-18T16:00:00.000Z", "failed", "Its conversation was deleted.");
    expect(
      decideRoutinePause({
        routine,
        history: [],
        run: fatalFail,
        at: new Date(fatalFail.at),
        intraday: true,
        fatal: true,
      }),
    ).toEqual({ reason: "Its conversation was deleted.", postNote: false });
  });
});
