// @vitest-environment happy-dom
// New app on the Apps page (concept/interface.md, "Apps page"): editors with a chat start an app
// from it, in a full-page conversation with the agent.
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { Api } from "../../api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { askPanel } from "../../chat/panel-size.ts";
import { appSummary, fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { AppsPage, type Viewer } from "./apps.tsx";

vi.mock("../../chat/panel-size.ts", () => ({ askPanel: vi.fn() }));

const SAM: Viewer = { email: "sam@acme.com", editor: false };
const MAYA: Viewer = { email: "maya@acme.com", editor: true };

const loaded =
  <T,>(value: T) =>
  async (): Promise<T> =>
    Promise.resolve(value);

const api = (): Api =>
  fakeApi({
    listApps: loaded([appSummary("daily-pulse", "Daily pulse")]),
    calendar: loaded(CALENDAR),
  });

function chat(): PageChat {
  return { conversations: [], ask: vi.fn(), open: vi.fn() };
}

async function show(person: Viewer, page?: PageChat): Promise<void> {
  render(
    <PageChatProvider value={page}>
      <AppsPage api={api()} person={person} />
    </PageChatProvider>,
  );
  await screen.findByText("Daily pulse");
}

const newApp = (): HTMLElement | null => screen.queryByRole("button", { name: "New app" });

beforeEach(() => {
  window.history.replaceState(null, "", "/apps");
});

test("New app asks the agent for a new app in a full-page chat, for an editor", async () => {
  const page = chat();
  await show(MAYA, page);
  const button = newApp();
  expect(button).not.toBeNull();
  if (button !== null) {
    fireEvent.click(button);
  }
  expect(askPanel).toHaveBeenCalledWith("full");
  expect(page.ask).toHaveBeenCalledWith({
    text: "I'd like to make a new app. Ask me what it should show.",
  });
});

test("a viewer, who can't create an app, has no New app", async () => {
  await show(SAM, chat());
  expect(newApp()).toBeNull();
});

test("without a chat there is no New app, since the agent makes apps", async () => {
  await show(MAYA);
  expect(newApp()).toBeNull();
});
