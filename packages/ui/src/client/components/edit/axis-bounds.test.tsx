// @vitest-environment happy-dom
import type { AppOp, ComboComponent, Component, SeriesComponent } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { resultOf } from "../../../../stories/sample.ts";
import { SamplePage } from "../../../../stories/sample-page.tsx";
import { ComponentForm } from "./form.tsx";
import { parseAxisBound, parsed } from "./numbers.ts";

const REVENUE = {
  name: "sales.net_revenue",
  title: "Net revenue",
  type: "number" as const,
  format: "currency",
};
const RATE = {
  name: "sales.return_rate",
  title: "Return rate",
  type: "number" as const,
  format: "percent",
};

const DATASET = resultOf(
  [REVENUE, RATE],
  [{ "sales.net_revenue": 12000, "sales.return_rate": 0.15 }],
);

const DATASETS = { sales: { state: "loaded" as const, value: DATASET } };

function renderForm(
  component: Component,
  edit = vi.fn<(_: AppOp) => Promise<void>>(async () => Promise.resolve()),
  scaleEnds?: { min?: number; max?: number },
) {
  return {
    edit,
    ...render(
      <SamplePage datasets={DATASETS}>
        <ComponentForm component={component} shown="Chart" scaleEnds={scaleEnds} edit={edit} />
      </SamplePage>,
    ),
  };
}

const SINGLE: SeriesComponent = {
  id: "rev",
  type: "line",
  dataset: "sales",
  y: ["sales.net_revenue"],
};

const HORIZONTAL: SeriesComponent = {
  id: "top",
  type: "bar",
  dataset: "sales",
  y: ["sales.net_revenue"],
  horizontal: true,
};

const PERCENT_STACKED: SeriesComponent = {
  id: "mix",
  type: "stacked_bar",
  dataset: "sales",
  y: ["sales.net_revenue"],
  percent: true,
};

const DUAL_LINE: SeriesComponent = {
  id: "dual",
  type: "line",
  dataset: "sales",
  y: ["sales.net_revenue", "sales.return_rate"],
  right: ["sales.return_rate"],
};

const COMBO: ComboComponent = {
  id: "pareto",
  type: "combo",
  dataset: "sales",
  bars: ["sales.net_revenue"],
  lines: ["sales.return_rate"],
};

describe("numbers helpers", () => {
  it("parses whole percents for percent axes without changing plain parsed()", () => {
    expect(parseAxisBound("25", true)).toBe(0.25);
    expect(parseAxisBound("25%", true)).toBe(0.25);
    expect(parseAxisBound("12.5%", true)).toBe(0.125);
    expect(parseAxisBound("25", false)).toBe(25);
    expect(parseAxisBound("%", true)).toBeUndefined();
    expect(parseAxisBound("1%2", true)).toBeUndefined();
    expect(parsed("%")).toBeUndefined();
    expect(parsed("1%2")).toBeUndefined();
    expect(parsed("1,250")).toBe(1250);
    expect(parsed("25%")).toBe(0.25);
    expect(parsed("25")).toBe(25);
  });
});

describe("AxisBounds in ComponentForm", () => {
  it("shows Y axis for single-axis charts, Value axis for horizontal bars, and hides on percent: true", () => {
    const first = renderForm(SINGLE);
    expect(screen.getByRole("region", { name: "Y axis" })).toBeTruthy();
    first.unmount();

    const horiz = renderForm(HORIZONTAL);
    expect(screen.getByRole("region", { name: "Value axis" })).toBeTruthy();
    horiz.unmount();

    renderForm(PERCENT_STACKED);
    expect(screen.queryByRole("region", { name: "Y axis" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Axes" })).toBeNull();
  });

  it("labels Left axis and Right axis on combo and dual-axis line charts", () => {
    const first = renderForm(COMBO);
    expect(screen.getByRole("region", { name: "Axes" })).toBeTruthy();
    expect(screen.getByLabelText("Left axis min")).toBeTruthy();
    expect(screen.getByLabelText("Right axis max")).toBeTruthy();
    first.unmount();

    renderForm(DUAL_LINE);
    expect(screen.getByRole("region", { name: "Axes" })).toBeTruthy();
    expect(screen.getByLabelText("Left axis max")).toBeTruthy();
    expect(screen.getByLabelText("Right axis min")).toBeTruthy();
  });

  it("displays and parses percent axes as whole percents (25 / 25% -> 0.25)", () => {
    const { edit } = renderForm({ ...COMBO, right_axis: { min: 0, max: 1 } });
    const rightMin = screen.getByLabelText<HTMLInputElement>("Right axis min");
    const rightMax = screen.getByLabelText<HTMLInputElement>("Right axis max");
    expect(rightMin.value).toBe("0");
    expect(rightMax.value).toBe("100");

    fireEvent.change(rightMin, { target: { value: "25%" } });
    fireEvent.blur(rightMin);
    expect(edit).toHaveBeenCalledWith({
      op: "component.update",
      id: "pareto",
      set: { right_axis: { min: 0.25, max: 1 } },
    });
  });

  it("shows an inline error without sending an op when min >= max", () => {
    const { edit } = renderForm({ ...SINGLE, y_axis: { min: 100, max: 500 } });
    const min = screen.getByLabelText<HTMLInputElement>("Y axis min");
    fireEvent.change(min, { target: { value: "500" } });
    fireEvent.blur(min);

    expect(screen.getByRole("alert").textContent).toBe("Min must be less than max.");
    expect(edit).not.toHaveBeenCalled();
  });

  it("preserves shared scale, shows sibling placeholders, blocks conflicting ends, and resets to { scale }", () => {
    const { edit } = renderForm({ ...SINGLE, y_axis: { scale: "sales", max: 5000 } }, undefined, {
      min: 0,
    });
    expect(screen.getByText("Shared scale: sales")).toBeTruthy();
    const min = screen.getByLabelText<HTMLInputElement>("Y axis min");
    expect(min.placeholder).toBe("From sales: 0");

    // Conflicting end with sibling chart in the same scale is refused inline.
    fireEvent.change(min, { target: { value: "100" } });
    fireEvent.blur(min);
    expect(screen.getByRole("alert").textContent).toBe("Scale sales sets min to 0.");
    expect(edit).not.toHaveBeenCalled();

    // Reset keeps the shared scale.
    fireEvent.click(screen.getByRole("button", { name: "Reset y axis" }));
    expect(edit).toHaveBeenCalledWith({
      op: "component.update",
      id: "rev",
      set: { y_axis: { scale: "sales" } },
    });
  });

  it("resets unshared bounds to null", () => {
    const { edit } = renderForm({ ...COMBO, right_axis: { min: 0, max: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Reset right axis" }));
    expect(edit).toHaveBeenCalledWith({
      op: "component.update",
      id: "pareto",
      set: { right_axis: null },
    });
  });

  it("rejects saving a min >= sibling shared-scale max", () => {
    const { edit } = renderForm({ ...SINGLE, y_axis: { scale: "sales" } }, undefined, {
      max: 100,
    });
    const min = screen.getByLabelText<HTMLInputElement>("Y axis min");
    fireEvent.change(min, { target: { value: "150" } });
    fireEvent.blur(min);
    expect(screen.getByRole("alert").textContent).toBe("Min must be less than max.");
    expect(edit).not.toHaveBeenCalled();
  });

  it("uses y measure order to decide right-axis percent formatting", () => {
    const ordered: SeriesComponent = {
      id: "ordered",
      type: "line",
      dataset: "sales",
      y: ["sales.return_rate", "sales.net_revenue"],
      right: ["sales.net_revenue", "sales.return_rate"],
    };
    const { edit } = renderForm(ordered);
    const max = screen.getByLabelText<HTMLInputElement>("Right axis max");
    fireEvent.change(max, { target: { value: "25" } });
    fireEvent.blur(max);
    expect(edit).toHaveBeenCalledWith({
      op: "component.update",
      id: "ordered",
      set: { right_axis: { max: 0.25 } },
    });
  });
});
