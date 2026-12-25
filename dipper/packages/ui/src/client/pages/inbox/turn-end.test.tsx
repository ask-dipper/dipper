import { expect, it } from "bun:test";
import { renderHook, waitFor } from "@testing-library/react";
import { useInboxChanges } from "../../data/change-signal.ts";
import { useTurnEnd } from "./turn-end.ts";

it("has Inbox read again when a turn ends, and once more when its run has settled", async () => {
  const { result, rerender } = renderHook(
    ({ running }) => {
      useTurnEnd(running, 5);
      return useInboxChanges();
    },
    { initialProps: { running: true } },
  );
  const before = result.current;
  rerender({ running: false });
  await waitFor(() => {
    expect(result.current).toBe(before + 2);
  });
});
