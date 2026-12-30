// What the store of functions that run without asking keeps and forgets. sql.stack.test.ts holds
// Postgres to the same.
import { expect, it } from "bun:test";
import { playApprovals } from "../test/store-scenarios.ts";
import { memoryApprovals } from "./approvals.ts";

it("keeps each person's newest yes for a function, until they take it back or leave", async () => {
  const pause = { function: "workspace.pause", code: "b", limit: 40 };
  expect(await playApprovals(memoryApprovals())).toMatchObject({
    maya: [{ function: "workspace.order" }, pause],
    removed: [true, false],
    left: [pause],
    sam: [],
  });
});
