// A run's log against a fake Dagster that answers with replies recorded from a real one
// (Dagster 1.13.28): a run whose step logged a request and a retry, then failed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dagsterRuns } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";
import logs from "./fixtures/runs-logs.json" with { type: "json" };
import logsMissing from "./fixtures/runs-logs-missing.json" with { type: "json" };

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

/** One page of a log as Dagster answers it. */
function page(messages: readonly string[], more: boolean, cursor: string) {
  const events = messages.map((message, index) => ({
    __typename: "LogMessageEvent",
    message,
    timestamp: String(1795316446000 + index),
    level: "INFO",
    stepKey: null,
  }));
  return {
    body: {
      data: { logsForRun: { __typename: "EventConnection", cursor, hasMore: more, events } },
    },
  };
}

describe("logs", () => {
  it("gives the latest lines, oldest first, with secrets and emails masked", async () => {
    dagster.replies.push({ body: logs });
    const log = await dagsterRuns(dagster.url).logs("run-1", 6);
    expect(log?.earlier).toBe(true);
    expect(
      log?.events.map(({ level, kind, step, message }) => [level, kind, step, message]),
    ).toEqual([
      ["INFO", "LogMessage", "boom", "GET https://api.example.com/pets?api_key=(masked) page 1"],
      ["WARNING", "LogMessage", "boom", "retrying for owner (masked)"],
      [
        "ERROR",
        "ExecutionStepFailure",
        "boom",
        'Execution of step "boom" failed. ValueError: The API said no. second line',
      ],
      [
        "DEBUG",
        "Engine",
        undefined,
        "Multiprocess executor: parent process exiting after 1.45s (pid: 30632)",
      ],
      [
        "ERROR",
        "RunFailure",
        undefined,
        "Execution of run for \"broken_load\" failed. Steps failed: ['boom']. ValueError: The API said no. second line",
      ],
      ["INFO", "Engine", undefined, "Process for run exited (pid: 30632)."],
    ]);
    expect(log?.events[0]?.at).toBe("2026-11-22T03:00:46.451Z");
    expect(dagster.received[0]?.variables).toEqual({ id: "run-1", limit: 1000 });
  });

  it("reads on to the end of a long log, and keeps only the last lines", async () => {
    dagster.replies.push(page(["one", "two"], true, "2"), page(["three"], false, "3"));
    const log = await dagsterRuns(dagster.url).logs("run-1", 2);
    expect(log?.events.map((event) => event.message)).toEqual(["two", "three"]);
    expect(log?.earlier).toBe(true);
    expect(dagster.received[1]?.variables).toEqual({ id: "run-1", after: "2", limit: 1000 });
  });

  it("cuts a long line", async () => {
    dagster.replies.push(page(["word ".repeat(200)], false, "1"));
    const log = await dagsterRuns(dagster.url).logs("run-1", 5);
    expect(log?.events[0]?.message).toHaveLength(601);
    expect(log?.earlier).toBe(false);
  });

  it("answers nothing for a run Dagster doesn't have", async () => {
    dagster.replies.push({ body: logsMissing });
    await expect(dagsterRuns(dagster.url).logs("nope", 5)).resolves.toBeUndefined();
  });
});
