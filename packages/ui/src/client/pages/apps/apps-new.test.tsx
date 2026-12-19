// New app on the Apps page (concept/interface.md, "Apps page"): editors with a chat pick a
// dashboard, a spreadsheet, or a full-page driver tree from one New app menu.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "bun:test";
import type { Api } from "../../api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { appSummary, fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { AppsPage, type Viewer } from "./apps.tsx";

const SAM: Viewer = { email: "sam@acme.com", editor: false };
const MAYA: Viewer = { email: "maya@acme.com", editor: true };

const loaded =
  <T,>(value: T) =>
  async (): Promise<T> =>
    Promise.resolve(value);

const api = (commands: Partial<Api> = {}): Api =>
  fakeApi({
    listApps: loaded([appSummary("daily-pulse", "Daily pulse")]),
    calendar: loaded(CALENDAR),
    ...commands,
  });

function chat(): PageChat {
  return { conversations: [], ask: vi.fn(), open: vi.fn() };
}

async function show(person: Viewer, page?: PageChat, commands?: Partial<Api>): Promise<void> {
  render(
    <PageChatProvider value={page}>
      <AppsPage api={api(commands)} person={person} />
    </PageChatProvider>,
  );
  await screen.findByText("Daily pulse");
}

const newApp = (): HTMLElement | null => screen.queryByRole("button", { name: "New app" });

function openNewAppMenu(): void {
  const button = newApp();
  expect(button).not.toBeNull();
  if (button !== null) {
    fireEvent.pointerDown(button, { button: 0, ctrlKey: false });
  }
}

beforeEach(() => {
  window.history.replaceState(null, "", "/apps");
});

test("New app offers Dashboard, Document, Spreadsheet, Driver tree, and Custom app instead of a separate spreadsheet button", async () => {
  const page = chat();
  await show(MAYA, page);
  expect(screen.queryByRole("button", { name: "New spreadsheet" })).toBeNull();
  openNewAppMenu();
  expect(await screen.findByRole("menuitem", { name: /^Dashboard\b/ })).toBeDefined();
  expect(screen.getByRole("menuitem", { name: /^Document\b/ })).toBeDefined();
  expect(screen.getByRole("menuitem", { name: /^Spreadsheet\b/ })).toBeDefined();
  expect(screen.getByRole("menuitem", { name: /^Driver tree\b/ })).toBeDefined();
  expect(screen.getByRole("menuitem", { name: /^Custom app\b/ })).toBeDefined();
});

test("New app → Custom app asks the agent for a custom app in chat", async () => {
  const page = chat();
  await show(MAYA, page);
  openNewAppMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Custom app\b/ }));
  expect(page.ask).toHaveBeenCalledWith({
    text: "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.",
  });
});

test("lists custom apps with a Custom app badge on the Apps page", async () => {
  await show(MAYA, chat(), {
    listApps: loaded([
      appSummary("daily-pulse", "Daily pulse"),
      appSummary("retention-crm", "Retention CRM", { customRuntime: "v1" }),
    ]),
  });
  expect(screen.getByText("Retention CRM")).toBeDefined();
  expect(screen.getByText("Custom app")).toBeDefined();
});

test("New app → Dashboard asks the agent for a dashboard in chat", async () => {
  const page = chat();
  await show(MAYA, page);
  openNewAppMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Dashboard\b/ }));
  expect(page.ask).toHaveBeenCalledWith({
    text: "I'd like to make a new dashboard. Ask me what it should show.",
  });
});

test("New app → Driver tree asks the agent for a full-page driver tree app in chat", async () => {
  const page = chat();
  await show(MAYA, page);
  openNewAppMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Driver tree\b/ }));
  expect(page.ask).toHaveBeenCalledWith({
    text: "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
  });
});

test("New app → Spreadsheet opens the spreadsheet dialog and creates a workbook", async () => {
  const createWorkbook = vi.fn(async (app: string) =>
    Promise.resolve({
      app,
      title: "Revenue plan",
      path: "/apps/revenue-plan",
      sheetId: "sheet-1",
      revision: 1,
    }),
  );
  await show(MAYA, chat(), { createWorkbook });
  openNewAppMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Spreadsheet\b/ }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), {
    target: { value: "Revenue plan" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create spreadsheet" }));
  await waitFor(() => {
    expect(window.location.pathname).toBe("/apps/revenue-plan");
  });
  expect(createWorkbook).toHaveBeenCalledWith(
    expect.stringMatching(/^revenue-plan-/),
    "Revenue plan",
  );
});

test("New app → Document opens the document dialog and creates a document draft", async () => {
  const createDocument = vi.fn(async (app: string) =>
    Promise.resolve({
      id: app,
      version: 0,
      published: false,
      app: null,
      changes: [],
      changed: [],
      drift: false,
      problems: [],
      createdAt: "2026-12-18T18:00:00.000Z",
      createdBy: "maya@acme.com",
      updatedAt: "2026-12-18T18:00:00.000Z",
      can: {
        edit: true,
        setVisibility: true,
        setOwner: true,
        lock: true,
        archive: true,
        restore: true,
      },
      path: "/apps/march-review",
      next: { command: "app.draft.get" as const, input: { app } },
    }),
  );
  await show(MAYA, chat(), { createDocument });
  openNewAppMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Document\b/ }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), {
    target: { value: "March review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create document" }));
  await waitFor(() => {
    expect(window.location.pathname).toBe("/apps/march-review");
  });
  expect(createDocument).toHaveBeenCalledWith(
    expect.stringMatching(/^march-review-/),
    "March review",
  );
});

test("a viewer, who can't create an app, has no New app, New document, or New spreadsheet", async () => {
  await show(SAM, chat());
  expect(newApp()).toBeNull();
  expect(screen.queryByRole("button", { name: "New document" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New spreadsheet" })).toBeNull();
});

test("without a chat there is no New app menu, only New document and New spreadsheet", async () => {
  await show(MAYA);
  expect(newApp()).toBeNull();
  expect(screen.getByRole("button", { name: "New document" })).toBeDefined();
  expect(screen.getByRole("button", { name: "New spreadsheet" })).toBeDefined();
});
