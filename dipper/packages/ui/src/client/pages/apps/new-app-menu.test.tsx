import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import { PageChatProvider } from "../../page-chat.ts";
import { NewAppMenu } from "./new-app-menu.tsx";

const made: string[] = [];
const asked: string[] = [];
const createWorkbook = async (app: string, title: string) => {
  made.push(`${app.replace(/-[0-9a-f]{8}$/, "-ID")} ${title}`);
  return Promise.resolve({ path: "/apps/new-spreadsheet" });
};
const createAnalysis = async (app: string, title: string) => {
  made.push(`${app.replace(/-[0-9a-f]{8}$/, "-ID")} ${title}`);
  return Promise.resolve({ path: "/apps/new-analysis" });
};
const api = { createWorkbook, createAnalysis };

function open(chat: boolean, makesAnalyses = false): void {
  const value = {
    conversations: [],
    ask: ({ text }: { readonly text: string }) => asked.push(text),
    open: () => undefined,
  };
  const menu = <NewAppMenu api={api} makesAnalyses={makesAnalyses} />;
  render(chat ? <PageChatProvider value={value}>{menu}</PageChatProvider> : menu);
}
const openMenu = (): HTMLElement[] => {
  fireEvent.pointerDown(screen.getByRole("button", { name: "New app" }), { button: 0 });
  return screen.getAllByRole("menuitem");
};
const pick = (name: RegExp): void => {
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name }));
};

it("lists each kind of app, with the question that starts the ones Dipper builds", () => {
  open(true);
  const items = openMenu();
  expect(items.map((item) => item.textContent)).toEqual([
    "DashboardCharts and KPIs on a grid",
    "SpreadsheetFormulas and live warehouse tabs",
    "Driver treeBreak down a metric by its drivers",
    "Custom appInteractive tool with custom code and state",
  ]);
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  asked.length = 0;
  for (const name of [/^Dashboard/, /^Driver tree/, /^Custom app/]) {
    pick(name);
  }
  expect(asked).toEqual([
    "I'd like to make a new dashboard. Ask me what it should show.",
    "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
    "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.",
  ]);
});

it.each([true, false])("names and creates a blank spreadsheet, chat: %s", async (chat) => {
  open(chat);
  const start = (): void => {
    pick(/^Spreadsheet/);
  };
  const field = async (): Promise<HTMLInputElement> => {
    const dialog = await screen.findByRole("dialog", { name: "New spreadsheet" });
    return within(dialog).getByLabelText<HTMLInputElement>("Name");
  };
  start();
  fireEvent.change(await field(), { target: { value: "Left behind" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  start();
  const name = await field();
  expect([name.value, name.placeholder]).toEqual(["", "Revenue plan"]);
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Create spreadsheet" });
  expect(submit.disabled).toBe(true);
  made.length = 0;
  fireEvent.change(name, { target: { value: " Q4 Plan! " } });
  await act(async () => {
    fireEvent.click(submit);
    await Promise.resolve();
  });
  expect(made).toEqual(["q4-plan-ID Q4 Plan!"]);
  expect(window.location.pathname).toBe("/apps/new-spreadsheet");
});

it("lets whoever makes notebooks name and create a blank notebook, with or without the chat", async () => {
  open(false, true);
  expect(openMenu().map((item) => item.textContent)).toEqual([
    "SpreadsheetFormulas and live warehouse tabs",
    "NotebookSQL and Python on any table",
  ]);
  fireEvent.click(screen.getByRole("menuitem", { name: /^Notebook/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "New notebook" }));
  made.length = 0;
  fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Why returns?" } });
  await act(async () => {
    fireEvent.click(dialog.getByRole("button", { name: "Create notebook" }));
    await Promise.resolve();
  });
  expect(made).toEqual(["why-returns-ID Why returns?"]);
  expect(window.location.pathname).toBe("/apps/new-analysis");
});
