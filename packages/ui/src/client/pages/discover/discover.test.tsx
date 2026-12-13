import type { Listing } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { TemplatePanel } from "./template.tsx";
import { DiscoverPage } from "./discover.tsx";
import { skillApi } from "./skill-api.ts";
import { catalogueApi } from "./catalogue-api.ts";

test("an editor can inspect sample rows, change the period and use a template in one action", async () => {
  const item: Listing = {
    id: "template:trading",
    title: "Trading",
    description: "Revenue",
    category: "App templates",
    audience: "Workspace",
    action: "Use template",
    author: "Dipper",
    ready: true,
    library: [],
    saved: false,
    status: "Preview app",
    requirements: ["Orders"],
  };
  vi.spyOn(catalogueApi, "list").mockResolvedValue([item]);
  vi.spyOn(catalogueApi, "get").mockResolvedValue(item);
  vi.spyOn(catalogueApi, "template").mockResolvedValue({
    ...item,
    shared: true,
    version: 1,
    canUse: true,
    canShare: false,
    layout: [{ id: "sales", title: "Net revenue", type: "kpi", placeholder: {} }],
  });
  const use = vi.spyOn(catalogueApi, "useTemplate").mockResolvedValue("/apps/new");
  render(<DiscoverPage />);
  expect(await screen.findByText("Sample · Net revenue")).toBeDefined();
  fireEvent.click(await screen.findByText("Trading"));
  expect(await screen.findByText(/Preview · sample data/)).toBeDefined();
  const first = screen.getByText("Net revenue").parentElement?.textContent;
  fireEvent.click(screen.getByText("7 days"));
  expect(screen.getByText("Net revenue").parentElement?.textContent).not.toBe(first);
  fireEvent.click(screen.getByRole("button", { name: "Use template" }));
  expect(use).toHaveBeenCalledWith(item.id, 7);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/discover");
});

test("Discover opens a readable detail and refreshes both tabs after saving", async () => {
  let item: Listing = {
    id: "skill:my-data",
    title: "My data",
    category: "Skills",
    description: "Explore this workspace",
    author: "Dipper",
    audience: "Everyone",
    action: "Run skill",
    requirements: [],
    status: "Ready",
    ready: true,
    library: [],
    saved: false,
  };
  vi.spyOn(catalogueApi, "list").mockImplementation(async () => Promise.resolve([item]));
  vi.spyOn(catalogueApi, "get").mockImplementation(async () =>
    Promise.resolve({ ...item, method: "Read the metrics." }),
  );
  vi.spyOn(skillApi, "get").mockResolvedValue({
    ...item,
    kind: "built-in",
    version: 1,
    inputs: [],
    name: "my-data",
    instructions: "Read the metrics.",
    enabled: true,
    pending: false,
    canRun: true,
    canEdit: false,
    canSwitch: false,
    canReview: false,
    canCopy: true,
    hasAccess: true,
  });
  const save = vi.spyOn(catalogueApi, "save").mockImplementation(async () => {
    item = { ...item, saved: true, library: ["All in library", "Saved for later"] };
    return Promise.resolve(item);
  });
  render(<DiscoverPage />);
  fireEvent.click(await screen.findByText("My data"));
  expect(await screen.findByText("Read the metrics.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
  expect(await screen.findByRole("button", { name: "Saved" })).toBeDefined();
  expect(save).toHaveBeenCalledWith(item.id, true);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: "Library" }));
  fireEvent.click(await screen.findByRole("button", { name: /Saved for later/ }));
  expect(screen.getByText("My data")).toBeDefined();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing here" } });
  expect(screen.getByText(/No matches/)).toBeDefined();
});

test("Explore resumes the reader’s checklist, keeps filters complete and offers the whole shelf", async () => {
  const item: Listing = {
    id: "collection:stock",
    category: "Collections",
    title: "Stock checks",
    description: "See what might sell out",
    author: "Dipper",
    audience: "Workspace",
    action: "Start collection",
    requirements: [],
    status: "1 of 2 verified",
    ready: true,
    library: [],
    saved: false,
    checklist: {
      started: "started:latest",
      steps: [
        { title: "Cover", category: "App templates", verified: true },
        { title: "Reminder", category: "Alerts", verified: false },
      ],
    },
  };
  const questions = ["First", "Second", "Third", "Fourth"].map((title): Listing => ({
    ...item,
    id: `question:${title}`,
    category: "Questions",
    title,
    status: "Ready",
  }));
  vi.spyOn(catalogueApi, "list").mockResolvedValue([item, ...questions]);
  render(<DiscoverPage />);
  const feature = await screen.findByRole("link", { name: /Stock checks.*Resume setup/ });
  expect(feature.getAttribute("href")).toBe("/discover?item=started%3Alatest");
  expect(feature.textContent).toContain("Cover");
  expect(feature.textContent).toContain("Reminder");
  expect(screen.queryByText("Fourth")).toBeNull();
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "stock checks" } });
  expect(screen.queryByText("Resume setup")).toBeNull();
  expect(screen.getByRole("link", { name: /Stock checks/ }).getAttribute("href")).toBe(
    "/discover?item=collection%3Astock",
  );
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "See all questions" }));
  expect(screen.getByText("Fourth")).toBeDefined();
  expect(screen.queryByText("Stock checks")).toBeNull();
});

test("previews copied charts in reading order and redraws the chosen bar orientation for the selected period", async () => {
  vi.spyOn(catalogueApi, "template").mockResolvedValue({
    id: "template:charts",
    title: "Charts",
    description: "Check layout",
    author: "maya@acme.com",
    shared: false,
    requirements: [],
    version: 1,
    canUse: true,
    canShare: false,
    layout: [
      {
        id: "table",
        type: "table",
        title: "Summary",
        at: { x: 0, y: 24, w: 4, h: 12 },
        placeholder: {},
      },
      {
        id: "last",
        type: "scatter",
        title: "Units",
        at: { x: 0, y: 12, w: 12, h: 12 },
        placeholder: {},
      },
      {
        id: "right",
        type: "line",
        title: "Volume",
        at: { x: 6, y: 0, w: 6, h: 12 },
        placeholder: {},
      },
      {
        id: "first",
        type: "bar",
        title: "Channel",
        horizontal: true,
        at: { x: 0, y: 0, w: 6, h: 12 },
        placeholder: {},
      },
    ],
  });
  render(<TemplatePanel id="template:charts">Save</TemplatePanel>);
  await screen.findByText("Volume");
  const headings = screen.getAllByRole("heading", { level: 4 });
  expect(headings.map((node) => node.textContent)).toEqual(["Channel", "Volume", "Units"]);
  expect(screen.getByRole("table", { name: "Summary" }).textContent).not.toMatch(
    /Orders|Online|In store/,
  );
  const bars = screen.getByRole("img", { name: /horizontal bar.*28 days/i });
  const initial = bars.innerHTML;
  expect(screen.getByRole("img", { name: /scatter/i })).toBeDefined();
  fireEvent.click(screen.getByText("7 days"));
  expect(screen.getByRole("img", { name: /horizontal bar.*7 days/i }).innerHTML).not.toBe(initial);
});
