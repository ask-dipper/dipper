import type { NoteView } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { SAMPLE_NOTES, sampleKnowledge } from "../../../../stories/sample-knowledge.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import type { Api, Session } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { ApiError } from "../../response.ts";
import { KnowledgePage } from "./knowledge.tsx";

interface Showing {
  readonly api?: Partial<Api>;
  readonly session?: Session;
  readonly part?: "company" | "you";
}

function show({ api = {}, session = sampleSession(), part = "company" }: Showing = {}) {
  render(
    <PageChatProvider value={DESK_CHAT}>
      <KnowledgePage
        session={session}
        part={part}
        api={sampleApi({ ...sampleKnowledge, ...api })}
        now={new Date("2026-11-11T15:00:00.000Z")}
      />
    </PageChatProvider>,
  );
}

const row = async (words: RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name: words, expanded: false });

it("lists every kind of entry by today's names, and finds one by its words", async () => {
  show();
  expect(await row(/Wholesale orders fell in March.*Wholesale orders · Priya/)).toBeDefined();
  expect(await row(/the CEO reads it on her phone.*Weekly sales · You/)).toBeDefined();
  expect(
    await row(/Keep Weekly sales to six cards.*Weekly sales.*Dipper follows this/),
  ).toBeDefined();
  expect(await row(/Black Friday sale.*Nov 24 to Dec 1 · Maya/)).toBeDefined();

  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "stockists moved" },
  });
  expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(1);
});

it("keeps history, raw entries and the log of changes to developers and admins", async () => {
  const listChanges = vi.fn(sampleKnowledge.listChanges);
  show({ api: { listChanges } });
  fireEvent.click(await row(/Wholesale orders fell/));
  const entry = screen.getByRole("complementary", { name: "Note" });
  expect(within(entry).queryByText("Raw entry")).toBeNull();
  expect(within(entry).queryByText("History")).toBeNull();
  expect(screen.queryByRole("radio", { name: "Changes" })).toBeNull();
  expect(listChanges).not.toHaveBeenCalled();
});

it("shows an admin an entry's history, and changes only when asked for", async () => {
  show({ session: MAYA });
  fireEvent.click(await row(/Wholesale orders fell/));
  expect(
    await screen.findByText(/Nov 7: Priya published “Wholesale orders fell in March.”/),
  ).toBeDefined();
  expect(screen.getByRole("button", { name: "Raw entry" })).toBeDefined();
  expect(screen.queryByText("Published an app")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Changes" }));
  expect(await row(/app/i)).toBeDefined();
});

it("replaces the person's own words, and puts a correction beside someone else's", async () => {
  const [wholesale, small] = SAMPLE_NOTES;
  const saved = async (note: NoteView) => Promise.resolve(note);
  const reviseNote = vi.fn(saved);
  const correctNote = vi.fn(saved);
  show({ api: { reviseNote, correctNote } });

  fireEvent.click(await row(/the CEO reads it/));
  fireEvent.click(screen.getByRole("button", { name: "Correct" }));
  fireEvent.change(screen.getByRole("textbox", { name: "The note" }), {
    target: { value: "The CEO reads Weekly sales on a tablet." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Correct" });
  expect(reviseNote).toHaveBeenCalledWith(small, "The CEO reads Weekly sales on a tablet.");

  fireEvent.click(await row(/Wholesale orders fell/));
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Correct" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Your correction" }), {
    target: { value: "It was three stockists." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Publish correction" }));
  await screen.findByRole("button", { name: "Correct" });
  expect(correctNote).toHaveBeenCalledWith(wholesale, "It was three stockists.");
});

it("leaves out an instruction about something the person can't open", async () => {
  const getSubjectName = async (): Promise<string> =>
    Promise.reject(
      new ApiError("No accessible subject has that reference.", { code: "not_found" }),
    );
  show({ api: { getSubjectName } });
  await row(/Wholesale orders fell/);
  expect(screen.queryByText(/Keep Weekly sales to six cards/)).toBeNull();
});

it("still shows the rest where notes aren't set up, and says why they are missing", async () => {
  const listNotes = async (): Promise<NoteView[]> =>
    Promise.reject(new ApiError("Notes need sign-in.", { code: "not_set_up" }));
  show({ api: { listNotes } });
  expect(await row(/Black Friday sale/)).toBeDefined();
  expect(screen.getByText("Notes aren’t shown. Notes need sign-in.")).toBeDefined();
});

it("lets the person switch memory off, forget a preference, and turn a suggestion down", async () => {
  const setConsent = vi.fn(sampleKnowledge.setConsent);
  const forgetMemory = vi.fn(sampleKnowledge.forgetMemory);
  const dismissSuggestion = vi.fn(sampleKnowledge.dismissSuggestion);
  show({ part: "you", api: { setConsent, forgetMemory, dismissSuggestion } });

  fireEvent.click(await screen.findByRole("switch", { name: "What you prefer" }));
  expect(setConsent).toHaveBeenCalledWith({ memory: false });

  fireEvent.click(screen.getByRole("button", { name: /^Forget Look at the US store/ }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, forget" }));
  expect(forgetMemory).toHaveBeenCalledWith("store");

  fireEvent.click(await screen.findByRole("button", { name: "No thanks" }));
  expect(dismissSuggestion).toHaveBeenCalledWith("returns");
});

it("lets an admin turn on notes in a workspace from before them, and sends others to one", async () => {
  let on = false;
  const api = {
    canKeepKnowledge: async () => Promise.resolve(on),
    turnOnKnowledge: async () => {
      on = true;
      return Promise.resolve({ changed: true });
    },
    listNotes: async (which: "published" | "mine") =>
      on
        ? sampleKnowledge.listNotes(which)
        : Promise.reject(new ApiError("Notes need stable IDs.", { code: "not_set_up" })),
  };
  show({ api, session: MAYA });
  fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
  expect(await row(/Wholesale orders fell/)).toBeDefined();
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

it("draws what people wrote in Markdown, under a clean title in the list", async () => {
  show();
  fireEvent.click(await row(/^Who Acme is/));
  const entry = screen.getByRole("complementary", { name: "Brand context" });
  expect(within(entry).getByRole("heading", { name: "Who Acme is" })).toBeDefined();
  expect(within(entry).getAllByRole("listitem")).toHaveLength(3);
  expect(within(entry).queryByText(/[#*]/)).toBeNull();
});
