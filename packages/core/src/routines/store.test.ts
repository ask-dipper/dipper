import { expect, it } from "vitest";
import { playRoutines, ROUTINE_ANSWERS } from "./scenario.ts";
import { memoryRoutines } from "./store.ts";

it("keeps routines and their runs in memory", async () => {
  await expect(playRoutines(memoryRoutines())).resolves.toEqual(ROUTINE_ANSWERS);
});
