// What the kernel does with work, on the store that keeps it in memory.
import { expect, it } from "bun:test";
import { KERNEL_CASES } from "../test/kernel-cases.ts";
import { memoryWork } from "./store.ts";

it.each(Object.entries(KERNEL_CASES))("%s", async (_shows, play) => {
  expect.hasAssertions();
  await play(memoryWork());
});
