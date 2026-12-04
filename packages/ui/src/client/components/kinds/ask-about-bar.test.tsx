// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { chartData } from "../../data/series.ts";
import { BY_CHANNEL, CHANNEL, REVENUE, RETURNS } from "../../../../stories/sample.ts";
import { SeriesChart } from "../series-chart.tsx";
import { reduceMotion } from "../../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../../test/client/components/sized-observer.ts";
import { AskAboutBar } from "./ask-about-bar.tsx";
import { barSelection } from "./bar-selection.ts";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

it("asks about the exact bar in a group only after choosing the action", async () => {
  const choose = vi.fn();
  const cube = { measures: [REVENUE.name, RETURNS.name], dimensions: [CHANNEL.name] };
  const data = chartData({ y: cube.measures }, BY_CHANNEL, {}, cube.dimensions);
  if (data === null) {
    throw new Error("Expected grouped bars.");
  }
  const context = {
    app: "weekly-sales",
    component: "revenue",
    dataset: "revenue_by_channel",
    inputs: {},
    cube,
    result: BY_CHANNEL,
    data,
  };
  render(
    <AskAboutBar choose={choose} selectionFor={(index, key) => barSelection(context, index, key)}>
      <SeriesChart kind="bar" data={data} />
    </AskAboutBar>,
  );
  const first = await screen.findByRole("button", { name: /^Online store · Net Revenue · / });
  const chart = screen.getByRole("group", { name: /^Bar chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "Enter" });
  expect(choose).not.toHaveBeenCalled();
  await screen.findByRole("dialog", { name: /^Online store · Net Revenue · / });
  const bar = screen.getByRole("button", { name: /^Online store · Returns · / });
  fireEvent.pointerDown(bar, { pointerType: "mouse" });
  fireEvent.click(bar);
  await screen.findByRole("dialog", { name: /^Online store · Returns · / });
  fireEvent.click(await screen.findByRole("button", { name: "Ask about this value" }));
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      metric: RETURNS.name,
      categories: [{ member: CHANNEL.name, value: "Online store" }],
    }),
  );
});
