// The work a server does by itself has what its owner's own calls have, so a routine works on its
// schedule as it did when they tried it.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { memoryStores } from "../stores.ts";
import { drain } from "../kernel/steps.ts";
import { startDue } from "../routines/due.ts";
import { answer } from "../test/result.ts";
import { ADS, outsideApis } from "../test/outside-apis.ts";
import { RoutineView } from "../routines/schema.ts";
import { kernelOf } from "./kernel.ts";

it("reaches outside APIs from a routine nobody started", async () => {
  const apis = await outsideApis();
  await apis.run("omar", "connection.save", ADS);
  const stores = memoryStores((error) => {
    throw error;
  });
  const routine = {
    ...{ name: "Which APIs", schedule: "0 * * * *" },
    task: { name: "command:connection.list", input: {} },
  };
  const { id } = answer(RoutineView, await apis.run("omar", "routine.create", routine, stores));
  const { repoDir, cube, timezone } = apis.as("omar");
  const settings = `timezone: ${timezone}\nweek_start: monday\n`;
  await writeFile(join(repoDir, "dipper.config.yaml"), settings);
  const report = (_pass: unknown, error: unknown): never => {
    throw error;
  };
  let at = new Date("2026-11-18T15:00:30.000Z").getTime();
  const kernel = kernelOf(
    { config: { repoDir, cube }, stores, services: { report, connections: apis.connections() } },
    () => new Date(at),
  );
  const due = { kernel, store: stores.routines, alerts: stores.alerts, timezone, chat: false };
  await startDue({ ...due, report: (error) => report("routines", error) });
  await drain(kernel);
  // It looks again half a minute later for how its command went.
  at += 30_000;
  await drain(kernel);
  expect(await stores.routines.get(id)).toMatchObject({ lastRun: { outcome: "ran" } });
});
