import { expect, type Mock } from "bun:test";

function isMock(value: unknown): value is Mock<(...args: unknown[]) => unknown> {
  return (
    typeof value === "function" && "_isMockFunction" in value && value._isMockFunction === true
  );
}

// A single assertion checks both the number of calls and their arguments.
expect.extend({
  toHaveBeenCalledExactlyOnceWith(received: unknown, ...args: unknown[]) {
    if (!isMock(received)) {
      throw new TypeError("Expected a mock function.");
    }
    const { calls } = received.mock;
    return {
      pass: calls.length === 1 && this.equals(calls[0], args),
      message: () =>
        `Expected ${this.isNot ? "no " : ""}single call with ${this.utils.printExpected(args)}. Received ${this.utils.printReceived(calls)}.`,
    };
  },
});
