// The part of stack/restart.sh that refuses to restart while Dagster loads something.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";

const SCRIPT = readFileSync(fileURLToPath(new URL("../stack/restart.sh", import.meta.url)), "utf8");
const CHECK = /^check_runs\(\) \{$.*?^\}$/msu.exec(SCRIPT)?.[0] ?? "";

/** Runs the check against a Dagster that answers this. */
function check(data: object) {
  const fakes = `
    docker() { if [[ $1 == port ]]; then echo 127.0.0.1:3010; else echo abc123; fi; }
    curl() { printf '%s' "$ANSWER"; }
    ANALYTICS_PROJECT=analytics-beta wait_until=0 loads_run=75`;
  const { status, stderr } = spawnSync(
    "bash",
    ["-euo", "pipefail", "-c", `${fakes}\n${CHECK}\ncheck_runs`],
    {
      encoding: "utf8",
      env: {
        PATH: `${dirname(Bun.which("jq") ?? "/usr/bin/jq")}:/usr/bin:/bin`,
        ANSWER: JSON.stringify({ data }),
      },
    },
  );
  return { status, stderr };
}

const answer = (jobs: readonly string[], histories: readonly string[]) => ({
  runsOrError: { results: jobs.map((jobName) => ({ jobName })) },
  partitionBackfillsOrError: { results: histories.map((id) => ({ id })) },
});

test("a restart goes ahead when nothing loads", () => {
  expect(check(answer([], []))).toEqual({ status: 0, stderr: "" });
});

test("a run that is active stops a restart", () => {
  const { status, stderr } = check(answer(["orders_load"], []));
  expect(status).toBe(75);
  expect(stderr).toContain("orders_load");
});

test("a history load stops a restart between two of its runs", () => {
  const { status, stderr } = check(answer([], ["abcd"]));
  expect(status).toBe(75);
  expect(stderr).toContain("a history load");
});

test("a Dagster that doesn't answer about both stops a restart", () => {
  expect(check({ runsOrError: { results: [] }, partitionBackfillsOrError: {} }).status).toBe(1);
});
