import { render, screen } from "@testing-library/react";
import { it, expect } from "bun:test";
import { COLUMN_WIDTH } from "@dipper/core/browser";
import { ColumnEdge } from "./table-resize.tsx";

const edges = { resize: () => undefined, commit: () => undefined, reset: () => undefined };
function column(width: number | undefined) {
  return (
    <table>
      <thead>
        <tr>
          <th>
            Orders
            <ColumnEdge field="orders" label="Orders" width={width} edges={edges} />
          </th>
        </tr>
      </thead>
    </table>
  );
}
it("announces a valid width for an automatically sized column and follows a manual width", () => {
  const { rerender } = render(column(undefined));
  const edge = screen.getByRole("separator", { name: "Resize Orders" });
  // Happy DOM has no layout. A zero measurement uses the minimum allowed width.
  expect(edge.getAttribute("aria-valuenow")).toBe(String(COLUMN_WIDTH.min));
  rerender(column(180));
  expect(edge.getAttribute("aria-valuenow")).toBe("180");
});
