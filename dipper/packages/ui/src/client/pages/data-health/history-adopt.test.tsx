// Recording copied history in a load's History dialog: what the check found is read, missed days are
// left out and checked again, and only then are the days recorded.
import { expect, it, vi } from "bun:test";
import type { AdoptStatus } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { sampleAdoption } from "../../../../stories/sample-history.ts";
import { ApiError } from "../../api.ts";
import type { AdoptHistoryCommands } from "../../stack-api.ts";
import { HistoryAdopt } from "./history-adopt.tsx";

const button = async (name: string | RegExp) => screen.findByRole("button", { name });

const LOAD = "shopify_orders_load";

/** Opens the form on a load whose history starts in 2023, and picks November 10 as the last day. */
async function opened(api: Partial<AdoptHistoryCommands> = {}) {
  const sample = sampleAdoption();
  const commands = {
    preview: vi.fn(api.preview ?? sample.preview),
    apply: vi.fn(api.apply ?? sample.apply),
    status: vi.fn(api.status ?? sample.status),
  };
  const changed = vi.fn();
  render(
    <HistoryAdopt
      api={commands}
      load={LOAD}
      first="2023-01-01"
      today="2026-11-18"
      changed={changed}
    />,
  );
  fireEvent.click(await button("Record copied history"));
  expect((await button("Check the copy")).hasAttribute("disabled")).toBe(true);
  await pick("Last full day copied", /November 10th/u);
  return { ...commands, changed };
}

async function pick(label: string, day: RegExp) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await button(day));
}

const ASK = { load: LOAD, from: "2023-01-01", to: "2026-11-10" };

/** Confirms what the check found, and records the days. */
async function record() {
  fireEvent.click(await screen.findByLabelText(/I compared what Dipper couldn’t check/u));
  expect((await button(/as loaded/u)).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByLabelText(/doesn’t have orders__discount_codes/u));
  fireEvent.click(await button(/as loaded/u));
}

it("checks the copy again without the missed days, and records only what was reviewed", async () => {
  const { preview, apply, changed } = await opened();
  fireEvent.click(await button("Check the copy"));

  fireEvent.click(await screen.findByLabelText(/Mar 3, 2024.*orders/u));
  expect(preview.mock.calls).toEqual([[ASK]]);
  expect(screen.queryByRole("button", { name: /as loaded/u })).toBeNull();
  fireEvent.click(await button("Leave these out and check again"));

  const leaveOut = [{ from: "2024-03-03", to: "2024-03-05" }];
  await button(/as loaded/u);
  expect(preview.mock.calls[1]).toEqual([{ ...ASK, leaveOut }]);
  expect(changed).toHaveBeenCalledTimes(2);
  await record();

  expect(await screen.findByText(/^Recorded\./u)).toBeTruthy();
  expect(apply.mock.calls).toEqual([
    [
      {
        ...ASK,
        leaveOut,
        preview: "adopt-preview",
        rows: 141_564,
        emptyDays: 4,
        unchecked: ["refunds"],
        absentTables: ["orders__discount_codes"],
      },
    ],
  ]);
  // Once as it starts, and once as it ends, so the days above are read again.
  await waitFor(() => {
    expect(changed).toHaveBeenCalledTimes(4);
  });
});

it("leaves out days the copy holds only in part, and can put them back", async () => {
  const { preview } = await opened();
  fireEvent.click(await button("Leave out days"));
  await pick("First day to leave out", /November 4th/u);
  expect((await button("Check the copy")).hasAttribute("disabled")).toBe(true);
  await pick("Last day to leave out", /November 5th/u);
  fireEvent.click(await button("Add"));
  await pick("First day to leave out", /November 8th/u);
  fireEvent.click(await button("Add"));
  fireEvent.click(await button(/^Put back Nov 8/u));
  fireEvent.click(await button("Check the copy"));
  await button(/as loaded/u);
  expect(preview.mock.calls).toEqual([
    [{ ...ASK, leaveOut: [{ from: "2026-11-04", to: "2026-11-05" }] }],
  ]);
});

const ended = (part: Partial<AdoptStatus["run"]>, rest: Partial<AdoptStatus> = {}) => {
  const { status } = sampleAdoption();
  return async (id: string): Promise<AdoptStatus> => {
    const sampled = await status(id);
    return id === "adopt-apply" ? { run: { ...sampled.run, ...part }, ...rest } : sampled;
  };
};

it("says the days are recorded when their counts can't be read, and offers no second try", async () => {
  await opened({ status: ended({}, { mode: "apply", note: "The days are recorded." }) });
  fireEvent.click(await button("Check the copy"));
  await record();
  expect(await screen.findByText(/^Recorded\./u)).toBeTruthy();
  expect(screen.getByText(/nothing to record again/u)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Check the copy" })).toBeNull();
});

it("says some days may be recorded when the run stops partway, and reads the days again", async () => {
  const { changed } = await opened({ status: ended({ status: "failed", reason: "Lost." }) });
  fireEvent.click(await button("Check the copy"));
  await record();
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Lost. Some days may be recorded. Check the copy again to record the rest.",
  );
  await waitFor(() => {
    expect(changed).toHaveBeenCalledTimes(3);
  });
});

/** An apply that fails with the error the first time, and starts the next. */
const failsOnce = (error: ApiError): AdoptHistoryCommands["apply"] => {
  let failed = false;
  return async (ask) => {
    if (failed) {
      return sampleAdoption().apply(ask);
    }
    failed = true;
    throw error;
  };
};

it("keeps the finished check when Dipper refuses to record, so the person can try again", async () => {
  const refusal = new ApiError("Wait for this load's runs to finish.", { code: "conflict" });
  const { preview, apply } = await opened({ apply: failsOnce(refusal) });
  fireEvent.click(await button("Check the copy"));
  await record();
  expect((await screen.findByRole("alert")).textContent).toBe(refusal.message);
  fireEvent.click(await button(/as loaded/u));
  expect(await screen.findByText(/^Recorded\./u)).toBeTruthy();
  expect(preview).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledTimes(2);
});

it.each([
  ["no reply", new ApiError("Can't reach Dipper's server.")],
  ["no answer from Dagster", new ApiError("Dagster didn't answer.", { code: "upstream" })],
])("keeps the check but won't record twice after %s", async (_, error) => {
  const { apply, changed } = await opened({ apply: failsOnce(error) });
  fireEvent.click(await button("Check the copy"));
  await record();
  expect((await screen.findByRole("alert")).textContent).toContain(
    `${error.message} Recording may have started`,
  );
  expect(screen.getByText(/The copy holds 141,564 rows/u)).toBeTruthy();
  const again = await button(/as loaded/u);
  expect(again.hasAttribute("disabled")).toBe(true);
  fireEvent.click(again);
  expect(apply).toHaveBeenCalledTimes(1);
  // As the check starts, and once the apply may have.
  expect(changed).toHaveBeenCalledTimes(2);

  fireEvent.click(await button("Check the copy"));
  await record();
  expect(await screen.findByText(/^Recorded\./u)).toBeTruthy();
});

it("says to keep the dialog open while a run goes", async () => {
  const { status } = sampleAdoption();
  await opened({
    status: async (id) => {
      const { run } = await status(id);
      return { run: { ...run, status: "running" } };
    },
  });
  fireEvent.click(await button("Check the copy"));
  expect((await screen.findByRole("status")).textContent).toContain("Keep this open");
});
