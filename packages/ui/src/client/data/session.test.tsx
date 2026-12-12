import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import type { Session } from "../api.ts";
import { NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { SettingsPage } from "../pages/settings/settings.tsx";
import type { Route } from "../navigation/router.tsx";
import { Shell } from "../shell/shell.tsx";
import { sampleSession } from "../../../stories/sample.ts";
import { LiveSession } from "./session.tsx";

test("a name saved on Profile shows in the top bar without loading the page again", async () => {
  let name = "Sam Lee";
  const api = fakeApi({
    session: async () => Promise.resolve(sampleSession({ name })),
    updateName: async (next: string) => {
      name = next;
      return Promise.resolve();
    },
    listApps: async () => Promise.resolve([]),
    listPins: async () => Promise.resolve([]),
    recentApps: async () => Promise.resolve([]),
  });
  const routes = (session: Session): Route[] => [
    { path: "/settings", page: () => <SettingsPage session={session} api={api} /> },
  ];
  window.history.replaceState(null, "", "/settings");
  render(
    <LiveSession initial={sampleSession({ name })}>
      {(session) => <Shell session={session} api={api} routes={routes(session)} chat={NO_CHAT} />}
    </LiveSession>,
  );
  const avatar = screen.getByRole("button", { name: /^Account/ });
  expect(avatar.textContent).toBe("SL");
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Robin Park" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await eventually(() => {
    expect(avatar.textContent).toBe("RP");
  });
  fireEvent.keyDown(avatar, { key: "Enter" });
  expect((await screen.findByRole("menu")).textContent).toContain("Robin Park");
});
