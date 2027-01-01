import { expect, test } from "bun:test";
import { rejectionOf } from "./rejection.ts";
import { eventually } from "./eventually.ts";

test("retries a failed check and preserves its last error at the deadline", async () => {
  let calls = 0;
  await eventually(() => {
    calls += 1;
    expect(calls).toBe(2);
  });
  const failure = new Error("still waiting");
  expect(
    await rejectionOf(
      eventually(
        () => {
          throw failure;
        },
        { timeout: 0 },
      ),
    ),
  ).toBe(failure);
});
