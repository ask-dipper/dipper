// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import type { TrimHistoryCommands } from "../../stack-api.ts";
import { HistoryTrim } from "./history-trim.tsx";

/** The client is on the west coast, three hours behind the browser these tests run in. */
const clock = () => ({ now: new Date(), timezone: "America/Los_Angeles" });

it("previews the consequences before offering the only destructive action", async () => {
  const preview = vi.fn<TrimHistoryCommands["preview"]>().mockResolvedValue({
    run: { id: "preview", status: "queued" },
    projectCheck: { id: "check", status: "queued" },
    warnings: [
      "Earlier orders go even if they were refunded in the retained period.",
      "Some returning customers will count as new.",
      "Comparisons against removed years are no longer supported.",
    ],
  });
  const apply = vi
    .fn<TrimHistoryCommands["apply"]>()
    .mockResolvedValue({ run: { id: "apply", status: "queued" } });
  const status = vi.fn<TrimHistoryCommands["status"]>().mockResolvedValue({
    run: {
      id: "preview",
      status: "succeeded",
      job: "source_history_trim",
      queuedAt: "2026-11-30T12:00:00Z",
    },
    cutoff: "2026-01-01",
    timeZone: "America/Los_Angeles",
    rows: { orders: 128 },
  });
  const check = vi.fn<TrimHistoryCommands["check"]>().mockResolvedValue({
    id: "check",
    status: "succeeded",
    job: "dbt_history_trim_check",
    queuedAt: "2026-11-30T12:00:00Z",
  });
  render(
    <HistoryTrim
      load="shopify_orders_load"
      latest="2026-11-30"
      api={{ preview, apply, status, check, rebuild: vi.fn() }}
      clock={clock()}
      changed={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button", { name: /^Delete/u })).toBeNull();
  const keepFrom = screen.getByLabelText("Keep from");
  expect(keepFrom.tagName).toBe("BUTTON");
  expect(document.querySelector('input[type="date"]')).toBeNull();
  fireEvent.click(keepFrom);
  pickChoice(await screen.findByRole("combobox", { name: "Choose the Month" }), "Jan");
  fireEvent.click(await screen.findByRole("button", { name: /January 1st, 2026/u }));
  fireEvent.click(screen.getByRole("button", { name: "Preview trim" }));
  const remove = await screen.findByRole("button", { name: "Delete before Jan 1, 2026" });
  expect(preview).toHaveBeenCalledWith({ load: "shopify_orders_load", cutoff: "2026-01-01" });
  expect(screen.getByText("Keep data from Jan 1, 2026 in America/Los_Angeles.")).toBeTruthy();
  expect(screen.getByText(/even if they were refunded/u)).toBeTruthy();
  expect(screen.getByText("Some returning customers will count as new.")).toBeTruthy();
  expect(screen.getByText(/Comparisons against removed years/u)).toBeTruthy();
  expect(screen.getByText("128")).toBeTruthy();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(remove);
  expect(apply).toHaveBeenCalledWith({
    load: "shopify_orders_load",
    cutoff: "2026-01-01",
    preview: "preview",
    projectCheck: "check",
  });
});

it("does not start a build when a preview finds an existing deletion receipt", async () => {
  const rebuild = vi.fn<TrimHistoryCommands["rebuild"]>();
  const preview = vi.fn<TrimHistoryCommands["preview"]>().mockResolvedValue({
    run: { id: "review", status: "queued" },
    projectCheck: { id: "check", status: "queued" },
    warnings: [],
  });
  const at = "2026-11-30T12:00:00Z";
  const status = vi.fn<TrimHistoryCommands["status"]>().mockResolvedValue({
    run: { id: "review", status: "succeeded", job: "source_history_trim", queuedAt: at },
    rows: { orders: 1 },
    receipt: "original",
  });
  const check = vi.fn<TrimHistoryCommands["check"]>().mockResolvedValue({
    id: "check",
    status: "succeeded",
    job: "dbt_history_trim_check",
    queuedAt: at,
  });
  render(
    <HistoryTrim
      load="shopify_orders_load"
      latest="2026-11-30"
      retainFrom="2026-01-01"
      api={{ preview, apply: vi.fn(), status, check, rebuild }}
      clock={clock()}
      changed={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Preview trim" }));
  await screen.findByRole("button", { name: "Start reporting build" });
  expect(rebuild).not.toHaveBeenCalled();
});

/** Previews Jan 1, 2026 while Dagster reports the trim run as given. */
function previewWhile(run: { status: "queued" | "running"; startedAt?: string }) {
  const queuedAt = new Date(Date.now() - 30 * 60_000).toISOString();
  const api: TrimHistoryCommands = {
    preview: vi.fn<TrimHistoryCommands["preview"]>().mockResolvedValue({
      run: { id: "review", status: "queued" },
      projectCheck: { id: "check", status: "queued" },
      warnings: [],
    }),
    apply: vi.fn(),
    rebuild: vi.fn(),
    status: vi.fn<TrimHistoryCommands["status"]>().mockResolvedValue({
      run: { id: "review", job: "source_history_trim", queuedAt, ...run },
      rows: {},
      timeZone: "America/Los_Angeles",
    }),
    check: vi.fn<TrimHistoryCommands["check"]>().mockResolvedValue({
      id: "check",
      status: "succeeded",
      job: "dbt_history_trim_check",
      queuedAt,
    }),
  };
  render(
    <HistoryTrim
      load="shopify_orders_load"
      latest="2026-11-30"
      retainFrom="2026-01-01"
      api={api}
      clock={clock()}
      changed={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Preview trim" }));
}

it("says how long the row count has been running", async () => {
  const startedAt = new Date(Date.now() - 20 * 60_000).toISOString();
  previewWhile({ status: "running", startedAt });
  expect(
    await screen.findByText(
      "Counting rows and checking the reporting models. Started 20 minutes ago.",
    ),
  ).toBeTruthy();
});

it("says when the preview waits for another run of the same source", async () => {
  previewWhile({ status: "queued" });
  expect(
    await screen.findByText("Waiting to start. Another run of this source may be ahead of it."),
  ).toBeTruthy();
});

it("reopens an existing audit and retries only the failed reporting build", async () => {
  const preview = vi.fn<TrimHistoryCommands["preview"]>().mockResolvedValue({
    run: { id: "review", status: "queued" },
    projectCheck: { id: "check", status: "queued" },
    warnings: [],
  });
  const at = "2026-11-30T12:00:00Z";
  const status = vi.fn<TrimHistoryCommands["status"]>().mockResolvedValue({
    run: { id: "review", status: "succeeded", job: "source_history_trim", queuedAt: at },
    rows: { orders: 1 },
    receipt: "original",
    build: { id: "failed", status: "failed" },
    appliedAt: "2026-11-30T12:00:00Z",
  });
  const check = vi.fn<TrimHistoryCommands["check"]>().mockResolvedValue({
    id: "check",
    status: "succeeded",
    job: "dbt_history_trim_check",
    queuedAt: at,
  });
  const rebuild = vi
    .fn<TrimHistoryCommands["rebuild"]>()
    .mockResolvedValue({ run: { id: "retry", status: "queued" } });
  const apply = vi.fn<TrimHistoryCommands["apply"]>();
  render(
    <HistoryTrim
      load="shopify_orders_load"
      latest="2026-11-30"
      retainFrom="2026-01-01"
      trimRun="original"
      api={{ preview, apply, status, check, rebuild }}
      clock={{ now: new Date("2026-12-01T15:00:00Z"), timezone: "America/Los_Angeles" }}
      changed={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Retry reporting build" }));
  expect(screen.getByText(/^Finished/u).textContent).toBe("Finished Nov 30, 4:00 AM");
  expect(status).toHaveBeenCalledWith("original");
  expect(rebuild).toHaveBeenCalledWith("review", true);
  expect(preview).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

it("reads the linked reporting build status when reopening a completed apply", async () => {
  const rebuild = vi.fn<TrimHistoryCommands["rebuild"]>();
  const status = vi.fn<TrimHistoryCommands["status"]>().mockResolvedValue({
    run: {
      id: "trim",
      status: "succeeded",
      job: "source_history_trim",
      queuedAt: "2026-11-30T12:00:00Z",
    },
    rows: { orders: 1 },
    receipt: "trim",
  });
  render(
    <HistoryTrim
      load="shopify_orders_load"
      latest="2026-11-30"
      retainFrom="2026-01-01"
      trimRun="trim"
      api={{ preview: vi.fn(), apply: vi.fn(), status, check: vi.fn(), rebuild }}
      clock={clock()}
      changed={vi.fn()}
    />,
  );
  await screen.findByRole("button", { name: "Start reporting build" });
  expect(status).toHaveBeenCalledWith("trim");
  expect(rebuild).not.toHaveBeenCalled();
});
