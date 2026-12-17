import type { App } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { ApiError, type Api } from "../api.ts";
import { PageProvider } from "../page.ts";
import { CardActions } from "./card-actions.tsx";
import { pageOf } from "../../../test/client/components/page.tsx";

const app: App = {
  id: "weekly-sales",
  title: "Weekly sales",
  datasets: { totals: { measures: ["sales.net_revenue"] } },
  layout: [],
};

function draw(commands: Partial<Api>, dataset: string | undefined = "totals") {
  const page = { ...pageOf(app, {}, commands), inputs: { channel: "web" } };
  render(
    <PageProvider value={page}>
      <CardActions id="totals-card" title="Net revenue" dataset={dataset} />
    </PageProvider>,
  );
}

/** Opens the card's actions and picks one. */
async function pick(item: string): Promise<HTMLElement> {
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Net revenue" }), {
    key: "Enter",
  });
  const menuItem = await screen.findByRole("menuitem", { name: item });
  fireEvent.click(menuItem);
  return menuItem;
}

const start = {
  query: { measures: ["sales.net_revenue"] },
  measures: [{ name: "sales.net_revenue", title: "Net revenue" }],
};

const alerts = {
  previewAlert: async () => Promise.reject(new ApiError("Not in this test.")),
  createAlert: async () => Promise.reject(new ApiError("Not in this test.")),
};

describe("Alert me", () => {
  it("opens the form over the dataset with the page's input values", async () => {
    const alertFromDataset = vi.fn(async () => Promise.resolve(start));
    draw({ alertFromDataset, ...alerts });
    expect(alertFromDataset).not.toHaveBeenCalled();
    await pick("Alert me");
    expect(await screen.findByLabelText("Threshold")).toBeDefined();
    expect(alertFromDataset).toHaveBeenCalledWith("weekly-sales", "totals", { channel: "web" });
    expect(screen.getByRole("dialog").textContent).toContain(
      "Net revenue for the dates and filters on the page now, as one number.",
    );
  });

  it("says why a dataset can't start an alert", async () => {
    const alertFromDataset = async () =>
      Promise.reject(new ApiError("An alert can't start from one yet."));
    draw({ alertFromDataset, ...alerts });
    await pick("Alert me");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "An alert can't start from one yet.",
    );
  });

  it("isn't offered on a component with no dataset, or where the page can't make alerts", async () => {
    const alertFromDataset = async () => Promise.resolve(start);
    draw({ alertFromDataset, exportApp: vi.fn(), ...alerts }, undefined);
    await pick("Export PNG");
    expect(screen.queryByRole("menuitem", { name: "Alert me" })).toBeNull();
    cleanup();
    draw({ exportApp: vi.fn() });
    await pick("Export PNG");
    expect(screen.queryByRole("menuitem", { name: "Alert me" })).toBeNull();
  });
});

describe("Export", () => {
  it("says a CSV is on its way, and won't start the same download twice", async () => {
    let finish: (file: { filename: string; csv: Blob }) => void = () => undefined;
    const exportDataset = vi.fn(
      async () =>
        new Promise<{ filename: string; csv: Blob }>((resolve) => {
          finish = resolve;
        }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:csv");
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
    draw({ exportDataset, exportApp: vi.fn() });
    await pick("Export CSV");
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "Preparing the CSV. A large one takes a few minutes.",
    );
    expect((await pick("Export CSV")).getAttribute("aria-disabled")).toBe("true");
    expect(exportDataset).toHaveBeenCalledOnce();
    finish({ filename: "sales-totals.csv", csv: new Blob(["Orders\r\n3\r\n"]) });
    await eventually(() => {
      expect(screen.queryByRole("status")).toBeNull();
    });
  });
});
