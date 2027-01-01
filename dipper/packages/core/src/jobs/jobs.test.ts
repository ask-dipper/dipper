// What jobs do, on the store that keeps them in memory.
import { expect, it } from "bun:test";
import { JOB_CASES } from "../test/job-cases.ts";
import { memoryJobs } from "./store.ts";

it.each(Object.entries(JOB_CASES))("%s", async (_shows, play) => {
  expect.hasAssertions();
  await play(memoryJobs());
});
