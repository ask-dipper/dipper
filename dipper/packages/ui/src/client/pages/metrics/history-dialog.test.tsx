// A metric's History: what a restore sends, and what it asks before it drops a draft.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { ORDERS_COUNT_DRAFT } from "../../../../stories/sample-metric-drafts.ts";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../../api.ts";
import { MetricHistoryDialog } from "./history-dialog.tsx";

const version = (commit: string, message: string) => ({
  commit,
  at: "2026-11-03T15:00:00.000Z",
  by: "li@acme.com",
  message,
});

function open(more: Partial<Api>) {
  const [onRestored, onClose] = [vi.fn(), vi.fn()];
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    metricHistory: async () =>
      Promise.resolve([version("c2", "Changed the title"), version("c1", "Added the metric")]),
    listKeptDrafts: async () => Promise.resolve([ORDERS_COUNT_DRAFT]),
    ...more,
  });
  const metric = { name: ORDERS_COUNT_DRAFT.name, title: "Orders" };
  render(<MetricHistoryDialog {...{ metric, api, onRestored, onClose }} />);
  return { onRestored, onClose };
}

const press = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
};

it("restores a version, and passes on what the draft holds that the version didn't", async () => {
  const restoreMetricVersion = vi.fn(async () => Promise.resolve({ notes: ["A note."] }));
  const { onRestored, onClose } = open({ restoreMetricVersion });
  await screen.findByText("Published now");
  expect(screen.queryByRole("button", { name: "Restore: Changed the title" })).toBeNull();
  await press("Restore: Added the metric");
  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  expect(restoreMetricVersion).toHaveBeenCalledWith("orders.count", "c1", undefined);
  expect(onRestored).toHaveBeenCalledWith("orders.count", expect.stringContaining("A note."));
});

it("asks before it drops a draft, then names the version the person was asked about", async () => {
  const restoreMetricVersion = vi.fn(async (_metric: string, _commit: string, over?: number) =>
    over === undefined
      ? Promise.reject(new ApiError("It has a draft.", { code: "conflict" }))
      : Promise.resolve({ notes: [] }),
  );
  const { onRestored, onClose } = open({ restoreMetricVersion });
  await press("Restore: Added the metric");
  await screen.findByText(/already has a draft, last changed by/);
  // On a phone the two buttons don't fit side by side, and would push the dialog's text past its edge.
  const answers = screen.getByRole("button", { name: "Keep the draft" }).parentElement;
  expect(answers?.className).toContain("flex-wrap");
  expect(onRestored).not.toHaveBeenCalled();
  await press("Discard them and restore");
  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  expect(restoreMetricVersion).toHaveBeenLastCalledWith(
    "orders.count",
    "c1",
    ORDERS_COUNT_DRAFT.version,
  );
});

it("says why a version can't be restored", async () => {
  open({
    restoreMetricVersion: async () => Promise.reject(new ApiError("It no longer fits the model.")),
  });
  await press("Restore: Added the metric");
  expect(await screen.findByText("It no longer fits the model.")).toBeTruthy();
});
