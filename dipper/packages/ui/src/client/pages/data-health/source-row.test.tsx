// A source with several schedules in the Loads table: one closed row until the person opens it,
// which shows a failure without being opened.
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { MANY_SOURCES } from "../../../../stories/sample-many-sources.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { DataHealthPage } from "./data-health.tsx";

const RUN_AUDIT = { name: "Run Impact Radius Weekly audit now" };
const WHOLE = { name: /^Impact Radius.*2 schedules$/u };

async function showLoads(): Promise<HTMLElement> {
  const api = sampleApi({ listLoads: async () => Promise.resolve(MANY_SOURCES) });
  render(<DataHealthPage api={api} runsLoads now={HEALTH_NOW} />);
  return screen.findByRole("button", WHOLE);
}

it("starts closed, even after a failure, which its row shows", async () => {
  const source = await showLoads();
  expect(source.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", RUN_AUDIT)).toBeNull();
  const row = source.closest("tr")?.textContent;
  expect(row).toContain("2 of 2 schedules on");
  expect(row).toContain("Failed");
  expect(row).toContain("Keep up to date");
});

it("opens to a row for each schedule, and closes again", async () => {
  const source = await showLoads();
  fireEvent.click(source);
  expect(screen.getByRole("button", RUN_AUDIT)).toBeTruthy();
  expect(screen.getByRole("rowheader", { name: /^Weekly audit/u })).toBeTruthy();
  fireEvent.click(source);
  expect(screen.queryByRole("button", RUN_AUDIT)).toBeNull();
});

it("opens History without opening the source", async () => {
  const source = await showLoads();
  fireEvent.click(screen.getByRole("button", { name: "History of Impact Radius" }));
  expect(source.getAttribute("aria-expanded")).toBe("false");
});
