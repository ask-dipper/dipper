// A conversation's use from before this process is read once, and read again after a failure.
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { baselines } from "./baselines.ts";

describe("baselines", () => {
  it("reads a conversation's use again on its next run when the first reading failed", async () => {
    const read = vi
      .fn<(conversation: number) => Promise<undefined>>()
      .mockRejectedValueOnce(new Error("Storage is busy."))
      .mockResolvedValue(undefined);
    const taken = baselines(read, new Map([["c-1", 1]]));
    expect((await rejectionOf(taken.take("c-1"))).message).toMatch("Storage is busy.");
    const completion: Promise<unknown> = taken.take("c-1");
    expect(await completion).toBeUndefined();
    await taken.take("c-1");
    expect(read).toHaveBeenCalledTimes(2);
  });
});
