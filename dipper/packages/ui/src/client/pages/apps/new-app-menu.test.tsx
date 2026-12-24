import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import { PageChatProvider } from "../../page-chat.ts";
import { NewAppMenu } from "./new-app-menu.tsx";

const made: string[] = [];
const asked: string[] = [];
const create = (kind: string) => async (app: string, title: string) => {
  made.push(`${kind} ${app.replace(/-[0-9a-f]{8}$/, "-ID")} ${title}`);
  return Promise.resolve({ path: `/apps/new-${kind}` });
};
const api = { createDocument: create("document"), createWorkbook: create("spreadsheet") };

function open(chat: boolean): void {
  const value = {
    conversations: [],
    ask: ({ text }: { readonly text: string }) => asked.push(text),
    open: () => undefined,
  };
  const menu = <NewAppMenu api={api} />;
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
    "DocumentNarrative review with live charts and text",
    "SpreadsheetFormulas and live warehouse tabs",
    "Driver treeBreak down a metric by its drivers",
    "Custom appInteractive tool with custom code and state",
  ]);
  const prompts = items.map((item) => item.getAttribute("data-dipper-next"));
  expect(prompts).toEqual([
    "I'd like to make a new dashboard. Ask me what it should show.",
    null,
    null,
    "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
    "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.",
  ]);
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  asked.length = 0;
  for (const name of [/^Dashboard/, /^Driver tree/, /^Custom app/]) {
    pick(name);
  }
  expect(asked).toEqual(prompts.flatMap((prompt) => (prompt === null ? [] : [prompt])));
});

it.each([
  ["document", "March business review", true],
  ["spreadsheet", "Revenue plan", true],
  ["document", "March business review", false],
  ["spreadsheet", "Revenue plan", false],
] as const)("names and creates a blank %s (like %s), chat: %s", async (kind, example, chat) => {
  open(chat);
  const start = (): void => {
    if (chat) {
      pick(new RegExp(`^${kind}`, "i"));
    } else {
      fireEvent.click(screen.getByRole("button", { name: `New ${kind}` }));
    }
  };
  const field = async (): Promise<HTMLInputElement> => {
    const dialog = await screen.findByRole("dialog", { name: `New ${kind}` });
    return within(dialog).getByLabelText<HTMLInputElement>("Name");
  };
  expect(screen.queryAllByRole("button", { name: "New app" })).toHaveLength(chat ? 1 : 0);
  start();
  fireEvent.change(await field(), { target: { value: "Left behind" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  start();
  const name = await field();
  expect([name.value, name.placeholder]).toEqual(["", example]);
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: `Create ${kind}` });
  expect(submit.disabled).toBe(true);
  made.length = 0;
  fireEvent.change(name, { target: { value: " Q4 Plan! " } });
  await act(async () => {
    fireEvent.click(submit);
    await Promise.resolve();
  });
  expect(made).toEqual([`${kind} q4-plan-ID Q4 Plan!`]);
  expect(window.location.pathname).toBe(`/apps/new-${kind}`);
});
