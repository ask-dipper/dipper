// What pages say where they would have used the chat, and who they name for what only an admin can do.
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { ReactElement } from "react";
import { sampleApi, sampleSession } from "../../../stories/sample.ts";
import { NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import type { Session } from "../api.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { SheetTabs } from "../workbook/tabs.tsx";
import { Shell } from "./shell.tsx";

const api = sampleApi({
  listApps: async () => Promise.resolve([]),
  listPins: async () => Promise.resolve([]),
  recentApps: async () => Promise.resolve([]),
});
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

it("leads an admin from a spreadsheet's menu to the settings", async () => {
  open(TABS, NO_CHAT, { admin: true });
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Add sheet" }), { key: "Enter" });
  const link = await screen.findByRole("menuitem", { name: "Set up AI chat" });
  expect(link.getAttribute("href")).toBe("/settings/api");
});
