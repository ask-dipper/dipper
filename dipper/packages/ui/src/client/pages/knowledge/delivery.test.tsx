// Who can read a note and when Dipper reads it: what an admin can choose, and what is sent.
import type { NoteView } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import {
  adminSearch,
  MARGINS,
  SAMPLE_NOTES,
  sampleKnowledge,
  WHO_ACME,
} from "../../../../stories/sample-knowledge.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import type { Api, Session } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { deliveryChanges, deliveryOf, FOR_EVERYONE, withFlag, withName } from "./delivery.ts";
import { KnowledgePage } from "./knowledge.tsx";

beforeEach(() => {
  window.history.replaceState(null, "", "/knowledge");
});
afterEach(cleanup);

function show(api: Partial<Api> = {}, session: Session = MAYA): void {
  render(
    <PageChatProvider value={DESK_CHAT}>
      <KnowledgePage
        session={session}
        api={sampleApi({ ...sampleKnowledge, searchContext: adminSearch, ...api })}
        now={new Date("2026-11-11T15:00:00.000Z")}
      />
    </PageChatProvider>,
  );
}

const press = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};
const pick = (name: string): void => {
  fireEvent.click(screen.getByRole("radio", { name }));
};
const type = (name: string, value: string): void => {
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
};
const isOff = (name: string): boolean =>
  screen.getByRole<HTMLButtonElement>("button", { name }).disabled;

async function startNote(): Promise<void> {
  await screen.findByRole("button", { name: /^Who Acme is.*In every answer/ });
  press("Add a note");
  type("Title", "Outlet closing");
  type("The note", "We close the outlet in May.");
}

it("sends only what changed, and null to take a limit away", () => {
  const some = { groups: ["finance"] };
  const held = deliveryOf({ activation: "always", audience: some, alwaysFor: some });
  expect(deliveryChanges(FOR_EVERYONE, FOR_EVERYONE)).toEqual({});
  expect(deliveryChanges(FOR_EVERYONE, held)).toEqual({
    activation: "always",
    audience: some,
    alwaysFor: some,
  });
  expect(deliveryChanges(held, { ...held, audience: undefined })).toEqual({ audience: null });
  // Who always gets it means nothing once nobody does.
  expect(deliveryChanges(held, { ...held, activation: "on_demand" })).toEqual({
    activation: "on_demand",
    alwaysFor: null,
  });
  const both = { groups: ["finance", "marketing"] };
  const turned = { groups: ["marketing", "finance"] };
  expect(deliveryChanges({ ...held, audience: both }, { ...held, audience: turned })).toEqual({});
  expect(withName(some, "groups", "finance", false)).toEqual({});
  expect(withFlag({ admins: true }, "admins", false)).toEqual({});
});

it("lets an admin choose who reads a note apart from whose answers always have it", async () => {
  const addNote = vi.fn(sampleKnowledge.addNote);
  show({ addNote });
  await startNote();
  const readers = screen.getByRole("radiogroup", { name: "Who can read it" });
  fireEvent.click(within(readers).getByRole("radio", { name: "Some people" }));
  // Nobody is picked yet, so there is nothing to save.
  expect(isOff("Save for these people")).toBe(true);
  fireEvent.click(await screen.findByRole("checkbox", { name: "marketing" }));
  // Maya isn't in marketing.
  expect(screen.getByText(/Pick something that includes you too/)).toBeDefined();
  expect(isOff("Save for these people")).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Admins" }));
  pick("In every answer");
  const always = screen.getByRole("radiogroup", { name: "In every answer for" });
  fireEvent.click(within(always).getByRole("radio", { name: "Some people" }));
  expect(isOff("Save for these people")).toBe(true);
  for (const box of screen.getAllByRole("checkbox", { name: "Developers" }).slice(1)) {
    fireEvent.click(box);
  }
  press("Save for these people");
  await waitFor(() => {
    expect(addNote).toHaveBeenCalledWith({
      title: "Outlet closing",
      text: "We close the outlet in May.",
      topics: [],
      aliases: [],
      activation: "always",
      audience: { groups: ["marketing"], admins: true },
      alwaysFor: { roles: ["developer"] },
    });
  });
});

it("offers neither choice to anyone who isn't an admin", async () => {
  const listAccess = vi.fn(sampleKnowledge.listAccess);
  show({ listAccess }, sampleSession({ role: "developer" }));
  await startNote();
  expect(screen.queryByRole("radiogroup", { name: "Who can read it" })).toBeNull();
  expect(screen.queryByRole("radiogroup", { name: "When Dipper reads it" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^In every answer:/ }));
  expect(await screen.findByText(/Dipper reads these before it answers/)).toBeDefined();
  expect(screen.queryByRole("combobox", { name: "Preview as" })).toBeNull();
  expect(listAccess).not.toHaveBeenCalled();
});

it("shows who can read an entry and whose answers have it, and takes a limit away", async () => {
  const reviseNote = vi.fn(async (note: NoteView) => Promise.resolve(note));
  show({ reviseNote });
  fireEvent.click(
    await screen.findByRole("button", {
      name: /How we talk about margin.*Some people.*In some people’s answers/,
    }),
  );
  expect(await screen.findByText("Only admins and the finance group")).toBeDefined();
  expect(
    screen.getByText(/every time it answers the finance group\. For anyone else/),
  ).toBeDefined();
  press("Correct");
  expect(isOff("Save")).toBe(true);
  pick("Everyone");
  press("Save");
  await waitFor(() => {
    expect(reviseNote).toHaveBeenCalledWith(MARGINS, {
      title: MARGINS.title,
      text: MARGINS.text,
      topics: ["Margin"],
      aliases: [],
      audience: null,
    });
  });
});

it("lets an admin change someone else's note only when Dipper always reads it", async () => {
  const theirs: NoteView = { ...WHO_ACME, author: "priya@acme.com" };
  const reviseNote = vi.fn(async (note: NoteView) => Promise.resolve(note));
  const correctNote = vi.fn(async (note: NoteView) => Promise.resolve(note));
  show({
    reviseNote,
    correctNote,
    getContext: async (id, revision) => {
      const entry = await sampleKnowledge.getContext(id, revision);
      return id === `note:${WHO_ACME.id}` ? { ...entry, note: theirs } : entry;
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: /^Who Acme is.*In every answer/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Correct" }));
  pick("When a question is about it");
  press("Save");
  await waitFor(() => {
    expect(reviseNote).toHaveBeenCalledWith(
      theirs,
      expect.objectContaining({ activation: "on_demand" }),
    );
  });

  fireEvent.click(await screen.findByRole("button", { name: /^Why wholesale fell/ }));
  await screen.findByRole("heading", { name: "Why wholesale fell in March" });
  press("Correct");
  // A correction has the readers of the note it corrects.
  expect(screen.queryByRole("radiogroup", { name: "Who can read it" })).toBeNull();
  type("Title", "Three stockists");
  type("Your correction", "It was three.");
  press("Publish correction");
  await waitFor(() => {
    expect(correctNote).toHaveBeenCalledWith(SAMPLE_NOTES[0], {
      title: "Three stockists",
      text: "It was three.",
      topics: ["Wholesale"],
      aliases: [],
    });
  });
});

it("says what is in every answer and its cost, for the person or someone an admin picks", async () => {
  const getAlways = vi.fn(sampleKnowledge.getAlways);
  show({ getAlways });
  const section = await screen.findByRole("region", { name: "In every answer" });
  fireEvent.click(
    await within(section).findByRole("button", {
      name: "In every answer: 1 entry, about 78 tokens",
    }),
  );
  expect(getAlways).toHaveBeenCalledWith(undefined);
  const as = await within(section).findByRole("combobox", { name: "Preview as" });
  fireEvent.keyDown(as, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "sam@acme.com" }));
  await waitFor(() => {
    expect(getAlways).toHaveBeenLastCalledWith("sam@acme.com");
  });
  expect(
    await within(section).findByRole("button", {
      name: /^In every answer for sam@acme.com: 1 entry/,
    }),
  ).toBeDefined();
  expect(within(section).getByText(/leaves out anything you can’t read/)).toBeDefined();
  fireEvent.click(within(section).getByRole("button", { name: "Who Acme is" }));
  expect(await screen.findByRole("complementary", { name: "Note" })).toBeDefined();
});
