// A conversation's use from before this process is read once, and read again after a failure.
import { describe, expect, it, vi } from "vitest";
import { baselines } from "./baselines.ts";

describe("baselines", () => {
  it("reads a conversation's use again on its next run when the first reading failed", async () => {
    const read = vi
      .fn<(conversation: number) => Promise<undefined>>()
      .mockRejectedValueOnce(new Error("Storage is busy."))
      .mockResolvedValue(undefined);
    const taken = baselines(read, new Map([["c-1", 1]]));
    await expect(taken.take("c-1")).rejects.toThrow("Storage is busy.");
    await expect(taken.take("c-1")).resolves.toBeUndefined();
    await taken.take("c-1");
    expect(read).toHaveBeenCalledTimes(2);
  });
});
