// @vitest-environment happy-dom
import { render, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { MetricIcon } from "./metric-icon.tsx";

const shown = (container: HTMLElement): string | null | undefined =>
  container.querySelector("svg")?.getAttribute("data-icon");

test("draws a Lucide icon by its name, with the chart line until it loads", async () => {
  const { container } = render(<MetricIcon name="circle-dollar-sign" />);
  expect(shown(container)).toBe("chart-line");
  await waitFor(() => {
    expect(shown(container)).toBe("circle-dollar-sign");
  });
});

test("draws the chart line for a name Lucide doesn't have", async () => {
  const { container } = render(<MetricIcon name="not-an-icon" />);
  // The list of Lucide's names loads first, so wait for it before checking the icon stayed.
  await import("./named-icon.tsx");
  await waitFor(() => {
    expect(container.querySelector("svg")).not.toBeNull();
  });
  expect(shown(container)).toBe("chart-line");
});
