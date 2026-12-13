import { describe, expect, it } from "bun:test";
import { decide, DEFAULT_FAILURES, recordedRun, type Outcome, type Situation } from "./decide.ts";
import type { AlertRun } from "./schema.ts";

const NOW = new Date("2026-11-18T14:00:00.000Z");

/** A run some hours before now. */
function run(hoursAgo: number, outcome: AlertRun["outcome"], sent = false): AlertRun {
  const at = new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString();
  return { at, outcome, row: null, asOf: null, error: null, sent };
}

function check(triggered: boolean) {
  return {
    kind: "checked",
    check: { triggered, columns: [], row: { triggered, value: 7 } },
    asOf: "2026-11-18T05:00:00.000Z",
  } satisfies Outcome;
}

const FAILED: Outcome = { kind: "failed", error: "Cube failed (500)" };

function situation(history: AlertRun[], more: Partial<Situation> = {}): Situation {
  return {
    alert: { options: {} },
    history,
    now: NOW,
    intraday: false,
    failures: DEFAULT_FAILURES,
    ...more,
  };
}

describe("a check that has an answer", () => {
  it("requests a message on the turn to true without recording it as sent", () => {
    for (const history of [[], [run(24, "false")], [run(1, "failed"), run(24, "false")]]) {
      const result = check(true);
      const decision = decide(situation(history), result);
      expect(decision).toEqual({ ...result, message: "triggered" });
      expect(recordedRun(decision, NOW, false)).toEqual({
        at: NOW.toISOString(),
        outcome: "true",
        row: { triggered: true, value: 7 },
        asOf: "2026-11-18T05:00:00.000Z",
        error: null,
        sent: false,
      });
    }
  });

  it("sends nothing while it stays true, or stays false", () => {
    const stays = decide(situation([run(1, "skipped"), run(24, "true", true)]), check(true));
    expect(recordedRun(stays, NOW, false).outcome).toBe("true");
    expect(stays.message).toBeUndefined();
    const quiet = decide(situation([run(24, "false")]), check(false));
    expect(recordedRun(quiet, NOW, false).outcome).toBe("false");
    expect(quiet.message).toBeUndefined();
  });

  it("sends on the next true run when the turn's message couldn't be sent", () => {
    const unsent = [run(24, "true"), run(48, "false")];
    expect(decide(situation(unsent), check(true)).message).toBe("triggered");
    const later = [run(24, "true", true), run(48, "true"), run(72, "false")];
    expect(decide(situation(later), check(true)).message).toBeUndefined();
  });

  it("is armed again by a turn to false", () => {
    const history = [run(24, "false"), run(48, "true", true)];
    expect(decide(situation(history), check(true)).message).toBe("triggered");
  });

  it("reminds every so often while true, counted from the last message", () => {
    const alert = { options: { repeatEveryHours: 72 } };
    const early = [run(24, "true"), run(48, "true", true)];
    expect(decide(situation(early, { alert }), check(true)).message).toBeUndefined();
    const due = [run(24, "true"), run(48, "true"), run(72, "true", true)];
    expect(decide(situation(due, { alert }), check(true))).toMatchObject({
      check: { triggered: true },
      message: "still_true",
    });
  });

  it("expires after sending when asked to", () => {
    const alert = { options: { expireAfterSending: true } };
    expect(decide(situation([], { alert }), check(true)).state).toEqual({
      state: "expired",
      pausedReason: null,
    });
    expect(decide(situation([], { alert }), check(false)).state).toBeUndefined();
  });

  it("says when it clears only when asked to", () => {
    const history = [run(24, "true", true)];
    expect(decide(situation(history), check(false)).message).toBeUndefined();
    const alert = { options: { notifyWhenClear: true } };
    expect(decide(situation(history, { alert }), check(false))).toMatchObject({
      check: { triggered: false },
      message: "cleared",
    });
    expect(decide(situation([run(24, "false")], { alert }), check(false)).message).toBeUndefined();
  });
});

describe("a failed run", () => {
  it("never counts as true or false", () => {
    const decided = decide(situation([run(24, "true", true)]), FAILED);
    const failed = recordedRun(decided, NOW, false);
    expect(failed).toEqual({
      at: NOW.toISOString(),
      outcome: "failed",
      row: null,
      asOf: null,
      error: "Cube failed (500)",
      sent: false,
    });
    expect(decided.message).toBeUndefined();
    // The check was true before the failure, so true again sends nothing.
    const after = decide(situation([failed, run(24, "true", true)]), check(true));
    expect(after.message).toBeUndefined();
  });

  it("tells the owner at the second in a row for a daily alert, once", () => {
    expect(decide(situation([run(24, "false")]), FAILED).message).toBeUndefined();
    const second = [run(24, "failed"), run(48, "false")];
    expect(decide(situation(second), FAILED).message).toBe("failing");
    const third = [run(24, "failed"), run(48, "failed", true), run(72, "false")];
    expect(decide(situation(third), FAILED).message).toBeUndefined();
  });

  it("tells the owner at the third in a row for an alert that runs more than once a day", () => {
    const second = [run(1, "failed"), run(2, "true")];
    expect(decide(situation(second, { intraday: true }), FAILED).message).toBeUndefined();
    const third = [run(1, "failed"), run(2, "skipped"), run(3, "failed"), run(4, "true")];
    expect(decide(situation(third, { intraday: true }), FAILED).message).toBe("failing");
  });

  it("follows the workspace's numbers", () => {
    const failures = { intraday: 1, daily: 1, pauseAfterDays: 1 };
    expect(decide(situation([], { failures }), FAILED).message).toBe("failing");
    const day = [run(24, "failed", true)];
    expect(decide(situation(day, { failures }), FAILED).message).toBe("paused");
  });

  it("pauses the alert after 7 days of nothing but failures", () => {
    const week = Array.from({ length: 7 }, (_, index) => run(24 * (index + 1), "failed"));
    expect(decide(situation(week), FAILED)).toMatchObject({
      kind: "failed",
      message: "paused",
      state: {
        state: "paused",
        pausedReason:
          "Its check failed on every run for 7 days. The last failure: Cube failed (500)",
      },
    });
    expect(decide(situation(week.slice(0, 6)), FAILED).state).toBeUndefined();
    // A run with an answer inside the week starts the count again.
    const broken = [...week.slice(0, 3), run(84, "false"), ...week.slice(3)];
    expect(decide(situation(broken), FAILED).state).toBeUndefined();
  });
});
