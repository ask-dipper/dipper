import { expect } from "bun:test";
import { waitFor } from "@testing-library/react";

/** The value axis' labels in one chart, top to bottom, once it has drawn them. */
export async function axisOf(chart: Element): Promise<string[]> {
  return waitFor(() => {
    const labels = [...chart.querySelectorAll<HTMLElement>("span.text-chart-label")]
      .map((label) => ({ text: label.textContent, top: label.parentElement?.style.top ?? "" }))
      .filter(({ top }) => top !== "")
      .sort((a, b) => Number.parseFloat(a.top) - Number.parseFloat(b.top))
      .map(({ text }) => text);
    expect(labels.length).toBeGreaterThan(1);
    return labels;
  });
}
