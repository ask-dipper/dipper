// The question before a CSV that goes past the usual limits (concept/commands.md#past-a-usual-limit).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError } from "../response.ts";
import * as files from "../download.ts";
import { DownloadMenu, useComponentDownloads } from "./exports.tsx";

const REASON = "The download has 3,012,345 rows, more than the usual 1,000,000.";

function Menu() {
  return <DownloadMenu items={useComponentDownloads("orders", "orders")} />;
}

afterEach(() => {
  mock.restore();
});

/** A page whose CSV stops at a limit until the person accepts going past it. */
async function stopped(code = "over_limit") {
  const accepted: (boolean | undefined)[] = [];
  const saved = spyOn(files, "download").mockImplementation(() => undefined);
  const api = fakeApi({
    exportDataset: async (_app, _dataset, _inputs, longer) => {
      accepted.push(longer);
      return longer === true
        ? Promise.resolve({ filename: "orders.csv", csv: new Blob(["orders"]) })
        : Promise.reject(new ApiError(REASON, { code }));
    },
  });
  render(
    <SamplePage api={api}>
      <Menu />
    </SamplePage>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "Export" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "CSV" }));
  return { accepted, saved };
}

it("says what a CSV past the limit costs, and downloads it once the person agrees", async () => {
  const { accepted, saved } = await stopped();
  const dialog = await screen.findByRole("dialog", { name: "Download it anyway?" });
  expect(dialog.textContent).toContain(REASON);
  expect(dialog.textContent).toContain("slow Dipper for others");
  fireEvent.click(screen.getByRole("button", { name: "Download anyway" }));
  await waitFor(() => {
    expect(saved).toHaveBeenCalledTimes(1);
  });
  expect(accepted).toEqual([false, true]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("leaves the CSV when the person doesn't", async () => {
  const { accepted } = await stopped();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(accepted).toEqual([false]);
});

it("only says why when no longer limit would help", async () => {
  await stopped("invalid_input");
  expect((await screen.findByText(REASON)).closest("[role=dialog]")).toBeNull();
});
