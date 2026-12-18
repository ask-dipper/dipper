import type { HomeThing, HomeOffers } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import type { Api } from "../../api.ts";
import type { PageChat } from "../../page-chat.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { HomeOffersSection } from "./home-offers.tsx";

const NOW = new Date("2026-12-10T15:00:00.000Z");

const thing = (id: HomeThing["id"], parts: Partial<HomeThing> = {}): HomeThing => ({
  id,
  tier: "start",
  done: false,
  hidden: false,
  ...parts,
});

const offersOf = (things: HomeThing[], parts: Partial<HomeOffers> = {}): HomeOffers => ({
  things,
  startHidden: false,
  canMark: true,
  ...parts,
});

const SKILLS: Awaited<ReturnType<Api["listSkills"]>> = [
  { name: "why-did-this-change", kind: "built-in", description: "Look into why a metric moved." },
  { name: "weekly-review", kind: "client", description: "Review last week." },
];

function show(offers: HomeOffers, commands: Partial<Api> = {}, conversations = 0) {
  const chat: PageChat = {
    conversations: Array.from({ length: conversations }, (_, at) => ({
      id: `c${String(at)}`,
      title: "Returns by product",
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      unread: false,
    })),
    ask: vi.fn(),
    open: vi.fn(),
  };
  const markHomeThing = vi.fn(async () => Promise.resolve(offers));
  const api = fakeApi({
    listHomeOffers: async () => Promise.resolve(offers),
    listSkills: async () => Promise.resolve(SKILLS),
    markHomeThing,
    ...commands,
  });
  render(<HomeOffersSection api={api} chat={chat} now={NOW} />);
  return { chat, markHomeThing };
}

const list = async (name: string): Promise<HTMLElement> => screen.findByRole("region", { name });

test("a new person gets the first things, with what is done checked off and counted", async () => {
  show(offersOf([thing("ask"), thing("pin", { done: true }), thing("repeat", { tier: "more" })]));
  const region = await list("Get to know Dipper");
  expect(region.textContent).toContain("1 of 2 done");
  const [ask, pin] = within(region).getAllByRole("listitem");
  expect(ask?.textContent).toContain("Ask a question about your data");
  expect(within(pin ?? region).getByLabelText("Done")).toBeTruthy();
  expect(within(pin ?? region).queryByRole("button")).toBeNull();
  expect(within(region).queryByText("Have Dipper repeat a question")).toBeNull();
});

test("a conversation counts as having asked a question", async () => {
  show(offersOf([thing("ask"), thing("pin")]), {}, 1);
  expect((await list("Get to know Dipper")).textContent).toContain("1 of 2 done");
});

test("running a skill names one the client wrote, sends it, and marks the thing done", async () => {
  const { chat, markHomeThing } = show(offersOf([thing("skill")]));
  fireEvent.click(await screen.findByRole("button", { name: "Run Weekly review" }));
  expect(chat.ask).toHaveBeenCalledWith({ text: "/weekly-review" });
  expect(markHomeThing).toHaveBeenCalledWith("skill", "done");
});

test("the dynamic summary offer starts by choosing an app in chat", async () => {
  const { chat, markHomeThing } = show(offersOf([thing("dynamic-summary", { tier: "more" })]));
  fireEvent.click(await screen.findByRole("button", { name: "Add a summary" }));
  expect(chat.ask).toHaveBeenCalledWith({
    text: "Help me choose an app, then add a dynamic summary to its draft. Ask me what it should explain.",
  });
  expect(markHomeThing).toHaveBeenCalledWith("dynamic-summary", "done");
});

test("a thing Dipper can see done isn't marked by its button", async () => {
  const { chat, markHomeThing } = show(offersOf([thing("alert")]));
  fireEvent.click(await screen.findByRole("button", { name: "Set an alert" }));
  expect(chat.ask).toHaveBeenCalledOnce();
  expect(markHomeThing).not.toHaveBeenCalled();
});

test("Hide puts the first things away, and the list moves on to what is left", async () => {
  const things = [thing("ask"), thing("repeat", { tier: "more" })];
  const { markHomeThing } = show(offersOf(things));
  markHomeThing.mockResolvedValueOnce(offersOf(things, { startHidden: true }));
  fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
  expect(markHomeThing).toHaveBeenCalledWith("start", "hidden");
  const region = await list("New things to do in Dipper");
  expect(within(region).getAllByRole("listitem")).toHaveLength(2);
});

test("later, each thing can be hidden, and one a release added lately reads as New", async () => {
  const { markHomeThing } = show(
    offersOf([
      thing("ask", { done: true }),
      thing("repeat", { tier: "more", added: "2026-12-08" }),
    ]),
  );
  const region = await list("New things to do in Dipper");
  expect(within(region).getByText("New")).toBeTruthy();
  fireEvent.click(
    within(region).getByRole("button", { name: "Hide “Have Dipper repeat a question”" }),
  );
  expect(markHomeThing).toHaveBeenCalledWith("repeat", "hidden");
});

test("with no database, nothing can be hidden", async () => {
  show(offersOf([thing("ask")], { canMark: false }));
  const region = await list("Get to know Dipper");
  expect(within(region).queryByRole("button", { name: "Hide" })).toBeNull();
});

test("shows nothing once nothing is left", async () => {
  const listSkills = vi.fn(async () => Promise.resolve(SKILLS));
  show(offersOf([thing("ask", { done: true })]), { listSkills });
  await Promise.resolve();
  expect(screen.queryByRole("region")).toBeNull();
  expect(listSkills).not.toHaveBeenCalled();
});
