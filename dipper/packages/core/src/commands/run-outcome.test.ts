// run.get shows what a pipe's check loaded to developers, masked, and to nobody else.
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { PipeCheck } from "../loads/pipe-checks.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { runCommand } from "../registry.ts";
import { runsWith } from "../test/active-runs.ts";
import { testContext } from "../test/context.ts";

const RUN: OneRun = {
  id: "check-1",
  job: "source_check",
  status: "succeeded",
  queuedAt: "2026-11-18T13:54:00.000Z",
  reported: [{ step: "check", details: { dataset: "check_helpdesk" } }],
};
const CHECK: PipeCheck = {
  run: RUN,
  version: 0,
  hosts: ["api.helpdesk.com"],
  tables: [
    { name: "tickets", rows: 1, columns: { email: "text" }, sample: [{ email: "ana@shop.com" }] },
  ],
};

const reading = (parts: Partial<Context>, role: "viewer" | "developer" = "developer") =>
  testContext({
    person: { email: "omar@acme.com", role, groups: [], admin: false, support: false },
    cube: { apiUrl: "http://127.0.0.1:1", secret: "unused" },
    repoDir: "/nowhere",
    runs: { ...runsWith([]), get: async () => Promise.resolve(RUN) },
    pipeChecks: {
      start: async () => Promise.resolve(RUN),
      latest: async () => Promise.resolve(undefined),
      read: async (id) => Promise.resolve(id === RUN.id ? CHECK : undefined),
    },
    ...parts,
  });

it("gives a developer the check's tables, with contacts masked, in place of the steps' reports", async () => {
  const reply = await runCommand("run.get", { run: RUN.id }, reading({}));
  expect(reply).toMatchObject({
    ok: true,
    result: { id: RUN.id, outcome: { kind: "pipe", version: 0, tables: [{ name: "tickets" }] } },
  });
  expect(reply).not.toHaveProperty("result.reported");
  expect(JSON.stringify(reply)).not.toContain("ana@shop.com");
  const waited = await runCommand(
    "run.wait",
    { run: RUN.id },
    reading({
      runs: {
        ...runsWith([]),
        get: async () => Promise.resolve(RUN),
        peek: async () => Promise.resolve(RUN),
      },
    }),
  );
  expect(waited).toMatchObject({ ok: true, result: { ended: true, outcome: { kind: "pipe" } } });
});

it.each<[string, Context]>([
  ["a viewer", reading({}, "viewer")],
  [
    "a developer on the analyst MCP profile",
    reading({ surface: { name: "mcp", profile: "analyst", scope: "write" } }),
  ],
])("shows %s the run alone", async (_, context) => {
  const reply = await runCommand("run.get", { run: RUN.id }, context);
  expect(reply).toMatchObject({ ok: true, result: { id: RUN.id } });
  expect(reply).not.toHaveProperty("result.outcome");
});
