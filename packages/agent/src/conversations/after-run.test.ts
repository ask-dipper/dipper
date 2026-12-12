// What a failure in the background after a run is: dropped only when closing the agent caused it.
import { SessionFailed } from "@earendil-works/pi-durable";
import { describe, expect, it } from "bun:test";
import { droppedOnClose } from "./after-run.ts";

describe("a failure while waiting for a run to end", () => {
  it("is dropped when the agent closed under the wait", () => {
    expect(droppedOnClose(new Error("Harness is closed"), true)).toBe(true);
  });

  it("is reported when the agent is still open", () => {
    expect(droppedOnClose(new Error("Harness is closed"), false)).toBe(false);
    expect(droppedOnClose(new Error("The disk is full"), false)).toBe(false);
  });

  it("is reported when storage failed, even once the agent is closing", () => {
    expect(droppedOnClose(new SessionFailed(new Error("The disk is full")), true)).toBe(false);
  });
});
