import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppKind } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { templatesApi } from "../../../../stories/templates.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { KINDS } from "./kinds.tsx";
import { NewAppPage } from "./new-app.tsx";
import { TemplatePage } from "./template-page.tsx";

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
const api = { createWorkbook, createAnalysis, ...templatesApi };

function open(chat: boolean, makesAnalyses = false): void {
  const value = {
    conversations: [],
    ask: ({ text }: { readonly text: string }) => asked.push(text),
    open: () => undefined,
  };
  const page = <NewAppPage api={api} makesAnalyses={makesAnalyses} />;
  render(chat ? <PageChatProvider value={value}>{page}</PageChatProvider> : page);
}
const choices = (): (string | null)[] =>
  within(screen.getByRole("list", { name: "Start blank" }))
    .getAllByRole("button")
    .map((choice) => choice.textContent);
const pick = (name: RegExp): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};

// A kind added to `app.create` or to templates fails here until it has a card in `CHOICES`.
it("has a card for every kind of app Dipper can make", () => {
  open(true, true);
  const shown = choices();
  const labels = new Map<string, string>(
    Object.entries(KINDS).map(([kind, { label }]) => [kind, label]),
  );
  const missing = [...new Set([...AppKind.enum, ...labels.keys()])].filter((kind) => {
    const label = labels.get(kind);
    return label === undefined || !shown.some((card) => card?.startsWith(label) === true);
  });
  expect(missing).toEqual([]);
});

it("lists each kind of app, with the question that starts the ones Dipper builds", () => {
  open(true);
  expect(choices()).toEqual([
    "DashboardCharts and KPIs on a grid",
    "SlidesYour numbers, ready to present",
    "SpreadsheetFormulas and live data tabs",
    "Driver treeA metric and what moves it",
    "Custom appYour own tool, built in chat",
  ]);
  asked.length = 0;
  for (const name of [/^Dashboard/, /^Slides/, /^Driver tree/, /^Custom app/]) {
    pick(name);
  }
  expect(asked).toEqual([
    "I'd like to make a new dashboard. Ask me what it should show.",
    "I'd like to make a new slide deck. Ask me what it's for and who will see it.",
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
  expect(choices()).toEqual([
    "SpreadsheetFormulas and live data tabs",
    "NotebookSQL and Python, step by step",
  ]);
  pick(/^Notebook/);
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

it("sends what someone describes to Dipper, and has no box without a chat", () => {
  open(true);
  const box = screen.getByRole<HTMLInputElement>("textbox", { name: "What do you want to make?" });
  const send = screen.getByRole<HTMLButtonElement>("button", { name: "Build it with Dipper" });
  expect(send.disabled).toBe(true);
  asked.length = 0;
  fireEvent.change(box, { target: { value: "  weekly sales by store " } });
  fireEvent.click(send);
  expect(asked).toEqual(["I'd like to make a new app: weekly sales by store"]);
  expect(box.value).toBe("");
  cleanup();
  open(false);
  expect(screen.queryByRole("textbox")).toBeNull();
});

const cards = async (): Promise<(string | null)[]> =>
  within(await screen.findByRole("list", { name: "Templates" }))
    .getAllByRole("link")
    .map((card) => card.getAttribute("href"));

it("brings the closest templates forward as someone types, and shows none without a chat", async () => {
  open(true);
  expect(await cards()).toEqual(["/new/support-load", "/new/weekly-numbers"]);
  const box = screen.getByRole("textbox", { name: "What do you want to make?" });
  fireEvent.change(box, { target: { value: "monday meeting" } });
  expect(await cards()).toEqual(["/new/weekly-numbers"]);
  fireEvent.change(box, { target: { value: "zebra" } });
  expect(await cards()).toHaveLength(2);
  cleanup();
  open(false);
  expect(screen.queryByRole("list", { name: "Templates" })).toBeNull();
});

it("narrows the templates to a team, and shows one under each team it suits", async () => {
  open(true);
  await cards();
  const team = (name: string): void => {
    fireEvent.click(screen.getByRole("radio", { name }));
  };
  expect(screen.queryByRole("radio", { name: "Finance" })).toBeNull();
  team("Leadership");
  expect(await cards()).toEqual(["/new/weekly-numbers"]);
  team("Sales and support");
  expect(await cards()).toEqual(["/new/support-load"]);
  team("Operations");
  expect(await cards()).toEqual(["/new/support-load", "/new/weekly-numbers"]);
});

it("asks Dipper to build the template someone uses", async () => {
  const value = {
    conversations: [],
    ask: ({ text }: { readonly text: string }) => asked.push(text),
    open: () => undefined,
  };
  render(
    <PageChatProvider value={value}>
      <TemplatePage api={api} id="weekly-numbers" />
    </PageChatProvider>,
  );
  asked.length = 0;
  fireEvent.click(await screen.findByRole("button", { name: "Use template" }));
  expect(asked).toEqual(["/template-weekly-numbers Make an app from this template with me."]);
  await screen.findByRole("img", { name: "Preview of Weekly numbers" });
});

it("says so when there is no such template", async () => {
  render(<TemplatePage api={api} id="gone" />);
  expect(await screen.findByRole("heading", { name: "This page isn’t available" })).toBeTruthy();
});
