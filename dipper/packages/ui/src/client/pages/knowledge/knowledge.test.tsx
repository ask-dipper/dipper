import type { ContextPage, NoteView } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { SAMPLE_NOTES, sampleKnowledge } from "../../../../stories/sample-knowledge.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import type { Api, Session } from "../../api.ts";
import { knowledgeLink } from "../../data/knowledge-link.ts";
import type { ContextQuery } from "../../knowledge-api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { ApiError } from "../../response.ts";
import { KnowledgePage } from "./knowledge.tsx";

interface Showing {
  readonly api?: Partial<Api>;
  readonly session?: Session;
  readonly part?: "company" | "you";
  readonly chat?: PageChat;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/knowledge");
});

function show({
  api = {},
  session = sampleSession(),
  part = "company",
  chat = DESK_CHAT,
}: Showing = {}) {
  render(
    <PageChatProvider value={chat}>
      <KnowledgePage
        session={session}
        part={part}
        api={sampleApi({ ...sampleKnowledge, ...api })}
        now={new Date("2026-11-11T15:00:00.000Z")}
      />
    </PageChatProvider>,
  );
}

const type = (name: string, value: string): void => {
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
};

const row = async (words: RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name: words, expanded: false });

it("groups entries by topic or subject, with where each came from and when Dipper reads it", async () => {
  show();
  const spring = await screen.findByRole("region", { name: "Spring collection" });
  expect(
    within(spring).getByRole("button", {
      name: /Spring collection launch.*Event · Mar 10, 2027 · You, Nov 8 · Looked up when needed/,
    }),
  ).toBeDefined();
  expect(within(spring).getByRole("button", { name: /Why the spring launch moved/ })).toBeDefined();
  expect(
    await row(/Why wholesale fell in March.*Wholesale orders · Priya, Nov 9.*Corrected/),
  ).toBeDefined();
  expect(await row(/Keep Weekly sales to six cards.*Dipper follows this/)).toBeDefined();
  expect(await row(/Who Acme is.*In every answer/)).toBeDefined();
  // Dipper doesn't go by a draft, so the whole list doesn't hold it.
  expect(screen.queryByText(/jacket recall/)).toBeNull();
});

it("asks the command for words, a kind and a topic, and never narrows a page by itself", async () => {
  const searchContext = vi.fn(sampleKnowledge.searchContext);
  show({ api: { searchContext } });
  await row(/Who Acme is/);
  expect(searchContext).toHaveBeenCalledWith({}, undefined);

  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: " spring drop " },
  });
  await waitFor(() => {
    expect(searchContext).toHaveBeenLastCalledWith({ contains: "spring drop" }, undefined);
  });
  await waitFor(() => {
    expect(screen.queryByText("Who Acme is")).toBeNull();
  });
  fireEvent.click(await row(/Why the spring launch moved/));
  fireEvent.click(screen.getByRole("radio", { name: "Notes" }));
  await waitFor(() => {
    expect(searchContext).toHaveBeenLastCalledWith(
      { contains: "spring drop", type: "note" },
      undefined,
    );
  });

  const entry = await screen.findByRole("complementary", { name: "Note" });
  fireEvent.click(within(entry).getByRole("button", { name: "Spring collection" }));
  await waitFor(() => {
    expect(searchContext).toHaveBeenLastCalledWith(
      { contains: "spring drop", topic: "Spring collection" },
      undefined,
    );
  });
});

it("reads the next page when asked, with the same filters", async () => {
  const searchContext = vi.fn(async (query: ContextQuery, after?: string): Promise<ContextPage> => {
    const { items } = await sampleKnowledge.searchContext(query);
    return after === undefined
      ? { items: items.slice(0, 2), next: "two", unavailable: [] }
      : { items: items.slice(2), unavailable: [] };
  });
  show({ api: { searchContext } });
  await row(/Why wholesale fell/);
  expect(screen.queryByText("Who Acme is")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(await row(/Who Acme is/)).toBeDefined();
  expect(await row(/Why wholesale fell/)).toBeDefined();
  expect(searchContext).toHaveBeenLastCalledWith({}, "two");
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("says when some of it couldn't be read, and doesn't call that empty", async () => {
  const searchContext = async (): Promise<ContextPage> =>
    Promise.resolve({ items: [], unavailable: ["Workspace notes"] });
  show({ api: { searchContext } });
  expect(await screen.findByText(/couldn’t read everything.*Workspace notes/)).toBeDefined();
  expect(screen.getByText("Nothing found in what Dipper could read.")).toBeDefined();
});

it("compares two versions of an entry, field by field", async () => {
  show();
  fireEvent.click(await row(/Spring collection launch/));
  const entry = await screen.findByRole("complementary", { name: "Event" });
  fireEvent.click(await within(entry).findByRole("button", { name: "What changed" }));
  fireEvent.click(
    await within(entry).findByRole("button", {
      name: "See what changed in the version from You, Nov 8",
    }),
  );
  expect(await within(entry).findByText("Mar 8, 2027")).toBeDefined();
  expect(within(entry).getByText("Starts:")).toBeDefined();
  // The first version has nothing before it to compare with.
  expect(within(entry).getAllByRole("button", { name: /^See what changed/ })).toHaveLength(1);
});

it("keeps raw entries and what changed across entries to developers and admins", async () => {
  const contextChanges = vi.fn(sampleKnowledge.contextChanges);
  show({ api: { contextChanges } });
  fireEvent.click(await row(/Why wholesale fell/));
  const entry = await screen.findByRole("complementary", { name: "Note" });
  await within(entry).findByRole("heading", { name: "Why wholesale fell in March" });
  expect(within(entry).queryByText("Raw entry")).toBeNull();
  expect(screen.queryByRole("radio", { name: "Changes" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "By" })).toBeNull();
  expect(contextChanges).not.toHaveBeenCalled();
});

it("shows an admin what changed, with the version before and no reason of its own", async () => {
  show({ session: MAYA });
  await row(/Why wholesale fell/);
  fireEvent.click(screen.getByRole("radio", { name: "Changes" }));
  const changes = await screen.findByRole("list", { name: "Changes" });
  expect(within(changes).getByText("Changed · Event · Sam, Nov 8")).toBeDefined();
  expect(within(changes).getByText("Mar 8, 2027")).toBeDefined();
  expect(within(changes).getByText("Mar 10, 2027")).toBeDefined();
  fireEvent.click(
    within(changes).getByRole("button", {
      name: "See the version before: Spring collection launch",
    }),
  );
  const entry = await screen.findByRole("complementary", { name: "Event" });
  expect(await within(entry).findByText(/This is an earlier version/)).toBeDefined();
  expect(within(entry).getByRole("button", { name: "Raw entry" })).toBeDefined();
  // What is wrong is put right in the version that holds today.
  expect(within(entry).queryByRole("button", { name: /^Remove/ })).toBeNull();
  fireEvent.click(within(entry).getByRole("button", { name: "See it as it is today" }));
  expect(await screen.findByRole("button", { name: /^Remove Spring/ })).toBeDefined();
});

it("finds the notes about a changed event on demand and opens the exact note", async () => {
  const searchContext = vi.fn(sampleKnowledge.searchContext);
  const getContext = vi.fn(sampleKnowledge.getContext);
  show({ session: MAYA, api: { searchContext, getContext } });
  await row(/Spring collection launch/);
  fireEvent.click(screen.getByRole("radio", { name: "Changes" }));
  const changes = await screen.findByRole("list", { name: "Changes" });
  expect(searchContext).toHaveBeenCalledTimes(1);
  fireEvent.click(within(changes).getByRole("button", { name: "Notes about this event" }));
  const [, , , moved] = SAMPLE_NOTES;
  fireEvent.click(
    await within(changes).findByRole("button", { name: /Why the spring launch moved/ }),
  );
  expect(searchContext).toHaveBeenLastCalledWith(
    { type: "note", subject: { kind: "event", id: moved?.subjects[0]?.id } },
    undefined,
  );
  await waitFor(() => {
    expect(getContext).toHaveBeenCalledWith(`note:${moved?.id ?? ""}`, moved?.revision);
  });
});

it("can attach a titled explanation to an event without widening its audience", async () => {
  const addNote = vi.fn(sampleKnowledge.addNote);
  show({ api: { addNote } });
  fireEvent.click(await row(/Spring collection launch/));
  const panel = await screen.findByRole("complementary", { name: "Event" });
  fireEvent.click(within(panel).getByRole("button", { name: "Notes about this event" }));
  fireEvent.click(
    await within(panel).findByRole("button", { name: "Add a note about this event" }),
  );
  type("Title", "Samples");
  type("The note", "They arrived late.");
  fireEvent.click(within(panel).getByRole("button", { name: "Share note" }));
  expect(
    await within(panel).findByRole("button", { name: "Add a note about this event" }),
  ).toBeDefined();
  expect(addNote).toHaveBeenCalledWith({
    title: "Samples",
    text: "They arrived late.",
    topics: ["Spring collection"],
    aliases: [],
    event: SAMPLE_NOTES[3]?.subjects[0]?.id,
  });
});

it("opens the exact version a correction in the changes was about", async () => {
  const getContext = vi.fn(sampleKnowledge.getContext);
  const [wholesale] = SAMPLE_NOTES;
  show({ session: MAYA, api: { getContext } });
  await row(/Why wholesale fell/);
  fireEvent.click(screen.getByRole("radio", { name: "Changes" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "See what it corrects: It was three stockists" }),
  );
  await waitFor(() => {
    expect(getContext).toHaveBeenCalledWith(`note:${wholesale?.id ?? ""}`, wholesale?.revision);
  });
});

it("opens the exact version an address names, and its correction from there", async () => {
  const getContext = vi.fn(sampleKnowledge.getContext);
  const [wholesale, , stockists] = SAMPLE_NOTES;
  const id = `note:${wholesale?.id ?? ""}`;
  window.history.replaceState(null, "", knowledgeLink({ id, revision: wholesale?.revision }));
  show({ api: { getContext } });
  const entry = await screen.findByRole("complementary", { name: "Note" });
  expect(getContext).toHaveBeenCalledWith(id, wholesale?.revision);
  fireEvent.click(within(entry).getByRole("button", { name: "It was three stockists" }));
  await waitFor(() => {
    expect(getContext).toHaveBeenLastCalledWith(`note:${stockists?.id ?? ""}`, undefined);
  });
  expect(window.location.search).not.toContain("revision");
});

it("says an entry is gone or out of reach without saying which", async () => {
  window.history.replaceState(null, "", knowledgeLink({ id: "note:hidden" }));
  show();
  expect(await screen.findByText(/isn’t here any more, or you can’t open it/)).toBeDefined();
  expect(await row(/Who Acme is/)).toBeDefined();
});

it("saves a new note with its title, topics and other names", async () => {
  const addNote = vi.fn(sampleKnowledge.addNote);
  show({ api: { addNote } });
  await row(/Who Acme is/);
  fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
  type("The note", "We close the outlet in May.");
  // A note always has a title a person gave it.
  expect(screen.getByRole("button", { name: "Save for everyone" })).toHaveProperty(
    "disabled",
    true,
  );
  type("Title", " Outlet closing ");
  const topics = screen.getByRole("combobox", { name: "Topics" });
  fireEvent.change(topics, { target: { value: "Stores, outlets" } });
  fireEvent.keyDown(topics, { key: "Enter" });
  const names = screen.getByRole("combobox", { name: "Also called" });
  fireEvent.change(names, { target: { value: "Factory store" } });
  fireEvent.blur(names);
  fireEvent.click(screen.getByRole("button", { name: "Save for everyone" }));
  await waitFor(() => {
    expect(addNote).toHaveBeenCalledWith({
      title: "Outlet closing",
      text: "We close the outlet in May.",
      topics: ["Stores, outlets"],
      aliases: ["Factory store"],
    });
  });
});

it("keeps what the person wrote when it can't be saved", async () => {
  const addNote = async (): Promise<NoteView> =>
    Promise.reject(new ApiError("Give the title on one line.", { code: "invalid_input" }));
  show({ api: { addNote } });
  await row(/Who Acme is/);
  fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
  type("Title", "Outlet");
  type("The note", "It closes.");
  fireEvent.click(screen.getByRole("button", { name: "Save for everyone" }));
  expect(await screen.findByText("Give the title on one line.")).toBeDefined();
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty("value", "Outlet");
});

it("replaces the person's own words, and puts a correction beside someone else's", async () => {
  const [wholesale, small] = SAMPLE_NOTES;
  const saved = async (note: NoteView) => Promise.resolve(note);
  const reviseNote = vi.fn(saved);
  const correctNote = vi.fn(saved);
  show({ api: { reviseNote, correctNote } });

  fireEvent.click(await row(/Weekly sales stays small/));
  fireEvent.click(await screen.findByRole("button", { name: "Correct" }));
  type("Title", "Weekly sales is for a tablet");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Correct" });
  expect(reviseNote).toHaveBeenCalledWith(small, {
    title: "Weekly sales is for a tablet",
    text: small?.text,
    topics: [],
    aliases: [],
  });

  fireEvent.click(await row(/Why wholesale fell/));
  await screen.findByRole("heading", { name: "Why wholesale fell in March" });
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Correct" }));
  type("Title", "Three stockists");
  type("Your correction", "It was three stockists.");
  fireEvent.click(screen.getByRole("button", { name: "Publish correction" }));
  await screen.findByRole("button", { name: "Correct" });
  expect(correctNote).toHaveBeenCalledWith(wholesale, {
    title: "Three stockists",
    text: "It was three stockists.",
    topics: ["Wholesale"],
    aliases: [],
  });
});

it("asks for a real title where an old note's first line stands in for one", async () => {
  const [, small] = SAMPLE_NOTES;
  const getContext = async (id: string) => {
    const entry = await sampleKnowledge.getContext(id);
    return small === undefined
      ? entry
      : { ...entry, note: { ...small, titleDerived: true as const } };
  };
  show({ api: { getContext } });
  fireEvent.click(await row(/Weekly sales stays small/));
  fireEvent.click(await screen.findByRole("button", { name: "Correct" }));
  expect(screen.getByText(/before notes had titles/)).toBeDefined();
});

it("shows the person's drafts apart from what everyone reads", async () => {
  const publishNote = vi.fn(async (note: Pick<NoteView, "id" | "revision">) => {
    const [first] = SAMPLE_NOTES;
    return first === undefined || note.id === "" ? Promise.reject(new Error("none")) : first;
  });
  const reviseDraft = vi.fn(async (note: NoteView) => Promise.resolve(note));
  show({ api: { publishNote, reviseDraft } });
  await row(/Who Acme is/);
  fireEvent.click(screen.getByRole("radio", { name: "Notes" }));
  const drafts = await screen.findByRole("region", { name: "Your drafts" });
  fireEvent.click(within(drafts).getByRole("button", { name: /jacket recall.*Only you/ }));
  const entry = await screen.findByRole("complementary", { name: "Draft" });
  // New words stay private. Only sharing publishes them.
  fireEvent.click(within(entry).getByRole("button", { name: "Correct" }));
  type("Title", "Ask about June");
  fireEvent.click(within(entry).getByRole("button", { name: "Save draft" }));
  fireEvent.click(await within(entry).findByRole("button", { name: "Share it" }));
  expect(reviseDraft).toHaveBeenCalledTimes(1);
  await waitFor(() => {
    expect(publishNote).toHaveBeenCalled();
  });
});

it("keeps what a word means as an ordinary note, found by its other name", async () => {
  const searchContext = vi.fn(sampleKnowledge.searchContext);
  show({ api: { searchContext } });
  await row(/Who Acme is/);
  const kinds = screen.getAllByRole("radio").map(({ textContent }) => textContent);
  expect(kinds.slice(kinds.indexOf("All"))).toEqual(["All", "Notes", "Instructions", "Events"]);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: "ST%" } });
  await waitFor(() => {
    expect(screen.queryByText("Who Acme is")).toBeNull();
  });
  fireEvent.click(await row(/Sell-through.*Note · You, Nov 6/));
  const entry = await screen.findByRole("complementary", { name: "Note" });
  expect(within(entry).getByText("ST%")).toBeDefined();
  expect(within(entry).getByRole("button", { name: "Correct" })).toBeDefined();
});

it("changes what chat keeps through the chat, and removes an event with its own ID", async () => {
  const removeEvent = vi.fn(async () => Promise.resolve(null));
  const askAbout = vi.fn();
  show({ api: { removeEvent }, session: MAYA, chat: { ...DESK_CHAT, askAbout } });
  fireEvent.click(await row(/Spring collection launch/));
  fireEvent.click(await screen.findByRole("button", { name: "Correct in chat" }));
  expect(askAbout).toHaveBeenCalledWith({ draft: "Change the event “Spring collection launch”: " });
  fireEvent.click(screen.getByRole("button", { name: "Remove Spring collection launch" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
  await waitFor(() => {
    expect(removeEvent).toHaveBeenCalledWith("spring-launch", expect.any(String));
  });
});

it("keeps the two switches separate and sends the person to Inbox for suggestions", async () => {
  const setConsent = vi.fn(sampleKnowledge.setConsent);
  const forgetMemory = vi.fn(sampleKnowledge.forgetMemory);
  show({ part: "you", api: { setConsent, forgetMemory } });

  fireEvent.click(await screen.findByRole("switch", { name: "What you prefer" }));
  expect(setConsent).toHaveBeenCalledWith({ memory: false });

  fireEvent.click(screen.getByRole("button", { name: /^Forget Look at the US store/ }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, forget" }));
  expect(forgetMemory).toHaveBeenCalledWith("store");

  const link = await screen.findByRole("link", { name: "Inbox" });
  expect(link.getAttribute("href")).toBe("/inbox");
  expect(screen.queryByRole("button", { name: "No thanks" })).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Work you repeat" }));
  expect(setConsent).toHaveBeenCalledWith({ routineSuggestions: false });
});

it("keeps a preference's own labels when its value changes", async () => {
  const editMemory = vi.fn(async () => sampleKnowledge.memoryReceipt());
  show({ part: "you", api: { editMemory } });
  fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0] ?? document.body);
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty("value", "My store");
  type("Title", "My usual store");
  type("What you prefer", "Look at the UK store");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(editMemory).toHaveBeenCalledWith(
      "store",
      "Look at the UK store",
      expect.objectContaining({ title: "My usual store", topics: ["Stores"] }),
    );
  });
});

it("lets an admin turn on notes in a workspace from before them, and sends others to one", async () => {
  let on = false;
  const api = {
    canKeepKnowledge: async () => Promise.resolve(on),
    turnOnKnowledge: async () => {
      on = true;
      return Promise.resolve({ changed: true });
    },
    searchContext: async (query: ContextQuery) =>
      Promise.resolve({
        ...(await sampleKnowledge.searchContext(on ? query : { ...query, type: "event" })),
        unavailable: on ? [] : ["Notes need stable IDs."],
      }),
  };
  show({ api, session: MAYA });
  fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
  expect(await row(/Why wholesale fell/)).toBeDefined();
  // The notes can show before the page has checked again and taken the offer away.
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
  });
  on = false;
  cleanup();

  show({ api });
  expect(await screen.findByText(/Ask an admin/)).toBeDefined();
  expect(await row(/Black Friday sale/)).toBeDefined();
  expect(screen.queryByText(/stable IDs/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
});

it("shows an instruction's steps, and the short version Dipper may read instead", async () => {
  show();
  fireEvent.click(await row(/Keep Weekly sales to six cards/));
  const entry = await screen.findByRole("complementary", { name: "Instruction" });
  expect(await within(entry).findByText(/Keep this dashboard to six cards/)).toBeDefined();
  expect(within(entry).getByText("Six cards at most.")).toBeDefined();
});

it("draws what people wrote in Markdown, under its title", async () => {
  show();
  fireEvent.click(await row(/^Who Acme is/));
  const entry = await screen.findByRole("complementary", { name: "Note" });
  expect(within(entry).getByRole("heading", { name: "Who Acme is" })).toBeDefined();
  expect(within(entry).getAllByRole("listitem")).toHaveLength(3);
  expect(within(entry).queryByText(/[#*]/)).toBeNull();
});
