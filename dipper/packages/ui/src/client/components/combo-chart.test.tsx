import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import { drawChartsWhole } from "../../../test/client/sized-boxes.ts";
import { comboData } from "../data/combo.ts";
import { ComboChart } from "./combo-chart.tsx";

drawChartsWhole();

const HOUR = "orders.created_at.hour";

it("gives labels with a time of day the room they need", async () => {
  const data = comboData(
    { x: HOUR, bars: ["orders.count"], lines: ["orders.sales"] },
    {
      columns: [
        { name: HOUR, type: "time", title: "Hour" },
        { name: "orders.count", type: "number", title: "Orders" },
        { name: "orders.sales", type: "number", title: "Sales" },
      ],
      current: {
        dates: null,
        truncated: false,
        rows: Array.from({ length: 24 }, (_, hour) => ({
          [HOUR]: `2026-11-14T${String(hour).padStart(2, "0")}:00:00.000`,
          "orders.count": hour,
          "orders.sales": hour * 40,
        })),
      },
      comparison: null,
      note: null,
    },
    {},
  );
  if (data === null) {
    throw new Error("The rows don't fit a chart.");
  }
  render(<ComboChart data={data} />);
  // The first label is centered near the plot's edge, which cuts its room.
  const [, ...labels] = await screen.findAllByText(/^Nov 14, \d+:00 [AP]M$/);
  expect(labels.length).toBeGreaterThan(1);
  for (const label of labels.slice(0, -1)) {
    expect(Number.parseFloat(label.style.maxWidth)).toBeGreaterThanOrEqual(120);
  }
});
