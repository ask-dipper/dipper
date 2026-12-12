import { expect, test } from "bun:test";
import { rejectionOf } from "./rejection.ts";
import { eventually } from "./eventually.ts";
import { spyOnGetter, stubGlobal } from "./stubs.ts";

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

test("an operation that fulfills cannot satisfy an expected rejection", async () => {
  const error = await rejectionOf(rejectionOf(Promise.resolve("success")));
  expect(error.message).toBe("Expected the operation to reject.");
});

class Item {
  readonly value = 6;
  get answer(): number {
    return this.value * 2;
  }
}
const item = new Item();
test("temporarily replaces inherited getters and globals", () => {
  spyOnGetter(item, "answer").mockReturnValue(15);
  stubGlobal("dipperTestFlag", false);
  stubGlobal("dipperTestFlag", true);
  expect(item.answer).toBe(15);
  expect(Reflect.get(globalThis, "dipperTestFlag")).toBe(true);
});

test("restores the original property descriptors", () => {
  expect(Object.hasOwn(item, "answer")).toBe(false);
  expect(Reflect.has(globalThis, "dipperTestFlag")).toBe(false);
});
