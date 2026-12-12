import { expect, it } from "bun:test";
import { playRoutines, ROUTINE_ANSWERS } from "./scenario.ts";
import { memoryRoutines } from "./store.ts";

it("keeps routines and their runs in memory", async () => {
  expect(await playRoutines(memoryRoutines())).toEqual(ROUTINE_ANSWERS);
});
