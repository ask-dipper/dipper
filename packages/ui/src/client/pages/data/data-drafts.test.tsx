// @vitest-environment happy-dom
// A cube's drafts on the Data page (concept/interface.md#drafts-in-the-app).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ApiError, type Api } from "../../api.ts";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import {
  BIG_ORDERS_SEGMENT_PREVIEW,
  CUBE_DRAFTS,
  DISCOUNT_CODE_KEPT,
  ORDERS_ACCESS_PREVIEW,
  ORDERS_EDIT_PREVIEW,
} from "../../../../stories/sample-cube-drafts.ts";
import { ACME_CUBES, sampleQuery } from "../../../../stories/sample-data.ts";
import { DataPage } from "./data.tsx";
import { cubeDraftKinds } from "../../drafts/cube-kinds.ts";

const DEVELOPER = cubeDraftKinds({ role: "developer", admin: false });

function acme(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listCubes: async () => Promise.resolve(ACME_CUBES),
    runQuery: async (query) => sampleQuery(query),
    listKeptDrafts: async (kind) => Promise.resolve(CUBE_DRAFTS[kind] ?? []),
    previewSegmentDraft: async () => Promise.resolve(BIG_ORDERS_SEGMENT_PREVIEW),
    getDimensionDraft: async () => Promise.resolve(DISCOUNT_CODE_KEPT),
    previewCubeAccessDraft: async () => Promise.resolve(ORDERS_ACCESS_PREVIEW),
    previewCubeEditDraft: async () => Promise.resolve(ORDERS_EDIT_PREVIEW),
    keptDraftSummary: async () => Promise.resolve(null),
    calendar: async () => Promise.resolve(CALENDAR),
    ...commands,
  });
}

const drafts = async () => within(await screen.findByRole("list", { name: "Drafts" }));
const open = async (name: RegExp, title: string) => {
  fireEvent.click(await (await drafts()).findByRole("button", { name }));
  return within(await screen.findByRole("region", { name: `Draft: ${title}` }));
};

test("lists the cube's own drafts above its rows, with how many beside its title", async () => {
  render(<DataPage api={acme()} drafts={DEVELOPER} />);
  const list = await drafts();
  expect(list.getAllByRole("button").map((row) => row.textContent)).toEqual([
    "New dimensionDiscount code",
    "Changed segmentBig orders",
    "Edit ofOrders",
    "Who sees itOrders",
  ]);
  expect(screen.getByText("4 drafts")).toBeDefined();
  expect(await screen.findByRole("table")).toBeDefined();
});

test("reads only the drafts of who sees a cube for an admin, and none for anyone else", async () => {
  const listKeptDrafts = vi.fn(async () => Promise.resolve([]));
  const { unmount } = render(
    <DataPage
      api={acme({ listKeptDrafts })}
      drafts={cubeDraftKinds({ role: "viewer", admin: true })}
    />,
  );
  await waitFor(() => {
    expect(listKeptDrafts).toHaveBeenCalledWith("cube.access");
  });
  expect(listKeptDrafts).toHaveBeenCalledTimes(1);
  unmount();
  listKeptDrafts.mockClear();
  render(<DataPage api={acme({ listKeptDrafts })} />);
  expect(await screen.findByRole("table")).toBeDefined();
  expect(listKeptDrafts).not.toHaveBeenCalled();
  expect(screen.queryByRole("list", { name: "Drafts" })).toBeNull();
});

test("opens a segment beside the rows, with the rows it keeps against every row", async () => {
  render(<DataPage api={acme()} drafts={DEVELOPER} />);
  const opened = await open(/Big orders/, "Big orders");
  expect(opened.getByText(/Last changed by li@acme.com/)).toBeDefined();
  expect(await opened.findByRole("region", { name: "Draft segment: Big orders" })).toBeDefined();
  expect(opened.getByText("9.3%")).toBeDefined();
  expect(screen.getByRole("table")).toBeDefined();
});

test("opens a dimension to what it reads and who sees it, and discards it at its version", async () => {
  const discardKeptDraft = vi.fn(async () => Promise.resolve());
  const getDimensionDraft = vi.fn(async () =>
    Promise.resolve({ ...DISCOUNT_CODE_KEPT, version: 3 }),
  );
  render(<DataPage api={acme({ discardKeptDraft, getDimensionDraft })} drafts={DEVELOPER} />);
  const opened = await open(/Discount code/, "Discount code");
  expect(await opened.findByText("discount_code")).toBeDefined();
  expect(opened.getByText("Every group that may read its column")).toBeDefined();
  fireEvent.click(opened.getByRole("button", { name: "Discard" }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }),
  );
  await waitFor(() => {
    expect(discardKeptDraft).toHaveBeenCalledWith({
      kind: "dimension",
      name: "orders.discount_code",
      version: 3,
    });
  });
  expect(await screen.findByText("Discarded the draft of Discount code.")).toBeDefined();
  expect(screen.queryByRole("region", { name: "Draft: Discount code" })).toBeNull();
});

test("shows who sees each field now and after, and what stops showing, then publishes", async () => {
  const publishKeptDraft = vi.fn(async () => Promise.resolve());
  render(
    <DataPage
      api={acme({ publishKeptDraft, keptDraftSummary: async () => Promise.resolve("Changes it.") })}
      drafts={DEVELOPER}
    />,
  );
  const opened = await open(/Who sees it/, "Orders");
  const row = await opened.findByRole("row", { name: /Order value/ });
  expect(
    within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent),
  ).toEqual(["Order value", "sales, marketing", "sales, finance"]);
  expect(
    opened.getByText("Stops showing for marketing: the app Campaign results, 1 alert."),
  ).toBeDefined();
  fireEvent.click(opened.getByRole("button", { name: "Publish" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Publish who sees Orders?")).toBeDefined();
  expect(await dialog.findByText("Changes it. Takes effect straight away.")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
  await waitFor(() => {
    expect(publishKeptDraft).toHaveBeenCalledWith({
      kind: "cube.access",
      name: "orders",
      version: 1,
    });
  });
  expect(await screen.findByText("Published who sees Orders.")).toBeDefined();
});

test("shows what an edit of the cube's file changes, then publishes the version shown", async () => {
  const publishKeptDraft = vi.fn(async () => Promise.resolve());
  render(<DataPage api={acme({ publishKeptDraft })} drafts={DEVELOPER} />);
  const opened = await open(/Edit of/, "Orders");
  expect(await opened.findByText("Moves the metric count.")).toBeDefined();
  expect(opened.getByText("Changes who can see orders: its access policy.")).toBeDefined();
  expect(opened.getByText("orders.count is used by the app Weekly sales.")).toBeDefined();
  // The changed metric over the last 30 days: as it is now, then as the draft makes it.
  expect(
    within(opened.getByRole("table"))
      .getAllByRole("row")
      .map((row) => row.textContent),
  ).toEqual(["MetricNowAfter", "Orders1,2531,190"]);
  fireEvent.click(opened.getByRole("button", { name: "Publish" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Publish the edit of Orders?")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
  await waitFor(() => {
    expect(publishKeptDraft).toHaveBeenCalledWith({
      kind: "cube.edit",
      name: "orders",
      version: 2,
    });
  });
});

test("shows a draft that changed since again instead of publishing it", async () => {
  const publishKeptDraft = vi.fn(async () =>
    Promise.reject(new ApiError("The draft changed since you read it.", { code: "conflict" })),
  );
  const previewSegmentDraft = vi.fn(async () => Promise.resolve(BIG_ORDERS_SEGMENT_PREVIEW));
  render(<DataPage api={acme({ publishKeptDraft, previewSegmentDraft })} drafts={DEVELOPER} />);
  const opened = await open(/Big orders/, "Big orders");
  await opened.findByRole("region", { name: "Draft segment: Big orders" });
  fireEvent.click(opened.getByRole("button", { name: "Publish" }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Publish" }),
  );
  expect(await screen.findByText(/The draft changed since you opened it/)).toBeDefined();
  await waitFor(() => {
    expect(previewSegmentDraft).toHaveBeenCalledTimes(2);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

/** The cube picker's row for a cube, by its address, once the picker in the heading opens. */
async function picked(heading: string) {
  const title = await screen.findByRole("heading", { level: 1, name: heading });
  fireEvent.click(within(title).getByRole("button"));
  const rows = await screen.findByRole("navigation", { name: "Cubes" });
  return (name: string) => {
    const row = within(rows)
      .getAllByRole("link")
      .find((link) => (link.getAttribute("href") ?? "").endsWith(`/${name}`));
    if (row === undefined) {
      throw new Error(`The picker doesn't list ${name}.`);
    }
    return within(row);
  };
}

test("marks a cube with drafts in the picker, and no other", async () => {
  render(<DataPage api={acme()} cube="visits" drafts={DEVELOPER} />);
  const row = await picked("Visits");
  const mark = await row("orders").findByRole("img", { name: "Draft" });
  expect(mark.getAttribute("title")).toBe("Draft");
  expect(row("visits").queryByRole("img", { name: "Draft" })).toBeNull();
});

test("marks for an admin only a cube whose draft is of who sees it", async () => {
  const visitsDraft = {
    kind: "dimension",
    name: "visits.device",
    title: "Device",
    by: "omar@acme.com",
    at: "2026-11-18T13:00:00.000Z",
    version: 1,
  };
  const listKeptDrafts = async (kind: string) =>
    Promise.resolve(kind === "dimension" ? [visitsDraft] : (CUBE_DRAFTS[kind] ?? []));
  const { unmount } = render(
    <DataPage
      api={acme({ listKeptDrafts })}
      cube="visits"
      drafts={cubeDraftKinds({ role: "viewer", admin: true })}
    />,
  );
  const row = await picked("Visits");
  expect(await row("orders").findByRole("img", { name: "Draft" })).toBeDefined();
  expect(row("visits").queryByRole("img", { name: "Draft" })).toBeNull();
  unmount();
  render(<DataPage api={acme({ listKeptDrafts })} cube="visits" drafts={DEVELOPER} />);
  const asDeveloper = await picked("Visits");
  expect(await asDeveloper("visits").findByRole("img", { name: "Draft" })).toBeDefined();
});

test("marks no cube in the picker for someone who may publish no draft", async () => {
  render(<DataPage api={acme()} cube="visits" drafts={[]} />);
  const row = await picked("Visits");
  expect(row("orders").queryByRole("img", { name: "Draft" })).toBeNull();
});
