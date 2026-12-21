import type { HistoryLoad } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { WaitingLine } from "./waiting.tsx";

const GOING: HistoryLoad = {
  id: "history-1",
  status: "running",
  from: "2023-01-01",
  to: "2026-07-21",
  days: 1298,
  loaded: 1024,
  failed: 0,
  canceled: 0,
  startedAt: "2026-07-22T12:00:00Z",
};

describe("WaitingLine", () => {
  it("writes a history load's days as every other count on the page is written", async () => {
    render(
      <WaitingLine
        runs={[{ kind: "history", id: GOING.id, load: "shopify" }]}
        api={{
          getRun: async () => Promise.reject(new Error("no runs expected")),
          loadHistory: async (load) => Promise.resolve({ load, historyLoads: [GOING] }),
        }}
        onEnded={() => undefined}
      />,
    );

    expect(await screen.findByText("1,024 of 1,298 days loaded")).toBeDefined();
  });
});
