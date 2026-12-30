// What pages say where they would have used the chat, and who they name for what only an admin can do.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { ReactElement } from "react";
import { sampleApi, sampleSession } from "../../../stories/sample.ts";
import { templatesApi } from "../../../stories/templates.ts";
import { CHAT_TURNED_OFF, fakeChatApi, NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import type { Session } from "../api.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { NewAppPage } from "../pages/new-app/new-app.tsx";
import { UnavailablePage } from "../states/unavailable.tsx";
import { SheetTabs } from "../workbook/tabs.tsx";
import { Shell } from "./shell.tsx";

const api = sampleApi({
  listApps: async () => Promise.resolve([]),
  listPins: async () => Promise.resolve([]),
  recentApps: async () => Promise.resolve([]),
});
const created = async () => Promise.resolve({ path: "/apps/new" });
const NEW_APP = (
  <NewAppPage
    api={{ createWorkbook: created, createAnalysis: created, ...templatesApi }}
    makesAnalyses={false}
  />
);
const ignore = (): void => undefined;
const TABS = (
  <SheetTabs
    gridId="grid"
    tabs={[{ id: "one", name: "Sheet1", kind: "sheet" }]}
    active="one"
    select={ignore}
    actions={{ blank: ignore, available: 100, upload: async () => Promise.resolve() }}
  />
);

const open = (page: ReactElement, chat: ChatApi, session: Partial<Session> = {}) =>
  render(
    <Shell
      session={sampleSession({ role: "editor", ...session })}
      api={api}
      routes={[{ path: window.location.pathname, page: () => page }]}
      chat={chat}
    />,
  );

const NEEDS = "Dashboards, driver trees, custom apps and templates need AI chat.";

it("says on New app what needs AI chat, and which admin can set it up", async () => {
  open(NEW_APP, NO_CHAT);
  const note = within(await screen.findByRole("note"));
  expect(note.getByText(`${NEEDS} AI chat isn’t set up yet.`)).toBeTruthy();
  expect(note.getByText("An admin can set it up: maya@acme.com.")).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Spreadsheet/u })).toBeTruthy();
});

it("leads an admin from New app to the settings", async () => {
  open(NEW_APP, CHAT_TURNED_OFF, { admin: true });
  const note = within(await screen.findByRole("note"));
  expect(note.getByText(`${NEEDS} An admin turned AI chat off.`)).toBeTruthy();
  expect(note.getByRole("link", { name: "Open AI settings" }).getAttribute("href")).toBe(
    "/settings/api",
  );
});

it("says nothing about it on New app while there is a chat", async () => {
  open(NEW_APP, fakeChatApi());
  expect(await screen.findByRole("button", { name: /^Dashboard/u })).toBeTruthy();
  expect(screen.queryByRole("note")).toBeNull();
});

it("says in a spreadsheet's menu why company data is off", async () => {
  open(TABS, CHAT_TURNED_OFF);
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Add sheet" }), { key: "Enter" });
  const menu = await screen.findByRole("menu");
  expect(
    within(menu).getByRole("menuitem", { name: "Company data" }).getAttribute("aria-disabled"),
  ).toBe("true");
  expect(menu.textContent).toContain("Company data needs AI chat. An admin turned AI chat off.");
  expect(menu.textContent).toContain("An admin can turn it on: maya@acme.com.");
  // Someone who can't see the menu hears it too: the keys skip an item that is off.
  const described = document.getElementById(menu.getAttribute("aria-describedby") ?? "");
  expect(described?.textContent).toContain("Company data needs AI chat.");
});

it("leads an admin from a spreadsheet's menu to the settings", async () => {
  open(TABS, NO_CHAT, { admin: true });
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Add sheet" }), { key: "Enter" });
  const link = await screen.findByRole("menuitem", { name: "Set up AI chat" });
  expect(link.getAttribute("href")).toBe("/settings/api");
});

const ASK = "If someone sent you this link, ask them to share it with you.";

it("names the admins on the page for a link the person can't open, and never says it exists", () => {
  open(<UnavailablePage />, fakeChatApi());
  expect(
    screen.getByText(
      `It may not exist, or it may not be shared with you. ${ASK} An admin can help too: maya@acme.com.`,
    ),
  ).toBeTruthy();
});

it("sends an admin to nobody else", () => {
  open(<UnavailablePage />, fakeChatApi(), { admin: true });
  expect(
    screen.getByText(`It may not exist, or it may not be shared with you. ${ASK}`),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Go to Apps" }));
  expect(window.location.pathname).toBe("/apps");
});
