import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import { KEEPER } from "../../../../test/client/chat/sample-keeper.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { RoutinesPage } from "./routines.tsx";

const chat: PageChat = {
  conversations: [],
  ask: () => undefined,
  open: () => undefined,
};

it.each([
  ["while chat is on", chat, true],
  ["and not while it is off", undefined, false],
])("points to the chat %s", async (_when, page, asks) => {
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    whoami: async () => Promise.resolve(KEEPER),
    listRoutines: async () => Promise.resolve([]),
  });
  render(
    <PageChatProvider value={page}>
      <RoutinesPage api={api} />
    </PageChatProvider>,
  );
  await screen.findByText(/on a schedule or when your data calls for it/u);
  expect(screen.queryByText(/Ask in the chat to make one/u) !== null).toBe(asks);
  expect(screen.queryByText(/choose Alert me/u) !== null).toBe(!asks);
});
