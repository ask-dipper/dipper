// A scatter plot's lines and section names in the Edit menu (concept/apps.md#hand-edits).
import { expect, it } from "bun:test";
import type { PlainOp, ScatterComponent } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RETURN_RATE, REVENUE, WEEKLY_WITH_RATE } from "../../../../stories/sample.ts";
import { SamplePage } from "../../../../stories/sample-page.tsx";
import { ComponentForm } from "./form.tsx";

const PLOT: ScatterComponent = {
  ...{ id: "dots", type: "scatter", dataset: "weekly", x: REVENUE.name, y: RETURN_RATE.name },
  reference_lines: { x: [{ how: "median" }], y: [{ how: "median" }] },
  sections: [
    { y: 2, label: "Watch" },
    { x: 2, y: 2, label: "Fix", color: "bad" },
  ],
};

function openMenu(component: ScatterComponent): PlainOp[] {
  const ops: PlainOp[] = [];
  render(
    <SamplePage datasets={{ weekly: { state: "loaded", value: WEEKLY_WITH_RATE } }}>
      <ComponentForm
        component={component}
        shown="Dots"
        edit={async (op) => {
          ops.push(op);
          return Promise.resolve();
        }}
      />
    </SamplePage>,
  );
  return ops;
}

it("names a section in its place on the plot, and tints the one picked", async () => {
  const ops = openMenu(PLOT);
  const boxes = screen.getAllByLabelText<HTMLInputElement>(/^Section \d from the left/u);
  expect(boxes.map(({ value }) => value)).toEqual(["Watch", "Fix", "", ""]);
  const low = screen.getByLabelText("Section 2 from the left, 1 from the bottom");
  fireEvent.change(low, { target: { value: "Keep" } });
  fireEvent.blur(low);
  const named = [...(PLOT.sections ?? []), { x: 2, y: 1, label: "Keep" }];
  await waitFor(() => {
    expect(ops).toEqual([{ op: "component.update", id: "dots", set: { sections: named } }]);
  });
  fireEvent.focus(screen.getByLabelText("Section 1 from the left, 2 from the bottom"));
  const tint = screen.getByRole("group", { name: "Tint Watch" });
  fireEvent.click(tint.querySelector('[aria-label="warning"]') ?? tint);
  expect(ops[1]).toMatchObject({
    set: { sections: [PLOT.sections?.[1], { y: 2, label: "Watch", color: "warning" }] },
  });
});

it("removes the names of sections a removed line no longer makes", () => {
  const ops = openMenu(PLOT);
  const line = screen.getByRole("group", { name: "X axis line 1" });
  fireEvent.click(line.querySelector('[aria-label="Remove the line"]') ?? line);
  expect(ops).toEqual([
    {
      op: "component.update",
      id: "dots",
      set: {
        reference_lines: { y: [{ how: "median" }] },
        sections: [{ y: 2, label: "Watch" }],
      },
    },
  ]);
});
