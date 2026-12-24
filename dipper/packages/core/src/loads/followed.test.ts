// Following a run: the reads Dipper makes while it waits aren't the person's.
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepo } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";
import { followedNow } from "./followed.ts";

const fake = fakeCube();

it("records a person's own read as usage, and not the ones Dipper makes while it waits", async () => {
  const recorded: string[] = [];
  const fail = (error: unknown): void => {
    throw error;
  };
  const log = usageLog(memoryUsage(), fail);
  const usage = { ...log, record: ({ command }: { command: string }) => recorded.push(command) };
  const context = { ...fake.as("omar@acme.com", await clientRepo(false)), usage };
  // This Dipper has no Dagster, so both reads are refused. A refused call is recorded all the same.
  await rejectionOf(followedNow({ kind: "run", id: "r1" }, context));
  expect(recorded).toEqual([]);
  await runCommand("run.get", { run: "r1" }, context);
  expect(recorded).toEqual(["run.get"]);
});
