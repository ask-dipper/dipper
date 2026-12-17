// A number the agent quotes from a query (concept/chat.md#numbers): numbers that open a
// card saying where the number is from, and plain words when it isn't the stored value.
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "bun:test";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { AgentAnswer, loadMarkdown } from "./messages.tsx";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";
import { QueriesProvider } from "./number-tag.tsx";
import type { Queries } from "./numbers.ts";

const REVENUE = "sales.net_revenue";
const CHANNEL = "sales.sales_channel";

const QUERIES: Queries = new Map([
  [
    "q3f9a1",
    {
      name: "q3f9a1",
      columns: [
        {
          name: CHANNEL,
          title: "Sales Sales channel",
          shortTitle: "Sales channel",
          type: "string",
        },
        {
          name: REVENUE,
          title: "Sales Net revenue",
          shortTitle: "Net revenue",
          type: "number",
          aggType: "sum",
          format: "currency",
        },
      ],
      rows: [
        { [CHANNEL]: "Online store", [REVENUE]: 41_249.6 },
        { [CHANNEL]: "Retail", [REVENUE]: 9800 },
      ],
      asOf: "2026-11-08T04:30:00.000Z",
    },
  ],
]);

function answer(text: string): void {
  render(
    <MetricsProvider value={metricsByName(ACME_METRICS.metrics)}>
      <QueriesProvider value={QUERIES}>
        <AgentAnswer text={text} />
      </QueriesProvider>
    </MetricsProvider>,
  );
}

// An answer draws once the Markdown renderer has loaded, which the app leaves to the first one.
beforeAll(loadMarkdown);

describe("a number tag", () => {
  it("underlines the metric definition but not its linked value", () => {
    answer(`[Net revenue](metric:${REVENUE}) was [$41,250](value:q3f9a1/0/${REVENUE}).`);
    expect(
      screen.getByRole("button", { name: "Net revenue" }).classList.contains("underline"),
    ).toBe(true);
    expect(screen.getByRole("button", { name: "$41,250" }).classList.contains("underline")).toBe(
      false,
    );
  });

  it("leaves a number that isn't the stored value, or points at nothing, as plain words", () => {
    answer(
      `Online made [$52,000](value:q3f9a1/0/${REVENUE}), retail [$9,800](value:q3f9a1/7/${REVENUE}), wholesale [$3](value:q0/0/${REVENUE}).`,
    );
    expect(screen.getByRole("article").textContent).toBe(
      "Online made $52,000, retail $9,800, wholesale $3.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the metric, the row, the query, and the as-of time on hover", async () => {
    answer(`Online made [$41.2K](value:q3f9a1/0/${REVENUE}).`);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "$41.2K" }), {
      pointerType: "mouse",
    });
    const row = await screen.findByText("Sales channel: Online store");
    const card = row.parentElement?.textContent ?? "";
    expect(card).toContain("$41,250");
    expect(card).toContain("Query: Net revenue by Sales channel · As of Nov 7, 11:30 PM");
  });
});
