import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleApi } from "../../../../stories/sample.ts";
import { PAGE_STARTS } from "../../browser/page-start.ts";
import { MetricsPage } from "./metrics.tsx";

it("lists metrics alone, and leaves what words mean to notes", async () => {
  render(<MetricsPage api={sampleApi()} />);
  expect(await screen.findByRole("searchbox")).toBeDefined();
  expect(screen.queryByText("Not tracked yet")).toBeNull();
  const start = PAGE_STARTS.find(({ paths }) => paths.includes("/metrics"));
  expect(start?.reads).toEqual([["metric.list", { include_unlisted: true }]]);
});
