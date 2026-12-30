import { expect, it } from "bun:test";
import { shownAfter } from "./shown.ts";

const tool = "recall";
const NOTE = { kind: "note" as const, id: "n1", revision: "r1", author: "[email]" };
const READ = {
  text: "> Checkout was down. Ask [email].",
  subjects: [],
  sources: [NOTE],
  leftOut: [{ kind: "note", id: "n2", revision: "r2" }],
  more: true,
  unavailable: [],
};
const shown = (result: object, ok = true) =>
  shownAfter({ tool }, { ok, blocks: [JSON.stringify({ ok, result })], images: [] });

it("keeps what recall gathered in an older conversation as it was given, masked, for the chat to list", () => {
  expect(shown(READ)).toEqual({
    context: { text: READ.text, sources: [NOTE], more: true },
  });
});

it("shows no card when nothing was found or the call failed", () => {
  expect(shown({ ...READ, sources: [] })).toEqual({});
  expect(shown(READ, false)).toEqual({});
  expect(
    shownAfter(
      { tool: "note.get" },
      { ok: true, blocks: [JSON.stringify({ ok: true, result: READ })], images: [] },
    ),
  ).toEqual({});
});

const ITEM = {
  id: "note:n1",
  revision: "r1",
  type: "note",
  title: "Why the spring launch moved",
  excerpt: "It waited for the samples. Ask [email].",
  topics: ["Spring collection"],
  aliases: ["Spring drop"],
  subjects: [],
  source: "Dipper",
  activation: "on_demand",
  author: "[email]",
  at: "2027-03-05T14:00:00.000Z",
  state: "published",
  corrected: true,
};
const SOURCE = {
  kind: "note" as const,
  id: "note:n1",
  revision: "r1",
  label: ITEM.title,
  author: "[email]",
  date: ITEM.at,
  corrected: true as const,
};
const ran = (called: string, result: object, ok = true) =>
  shownAfter({ tool: called }, { ok, blocks: [JSON.stringify({ ok, result })], images: [] });

it("lists what a search found, as found and not as read", () => {
  const event = { ...ITEM, id: "event:e1", type: "event", title: "Spring launch", excerpt: "" };
  const page = { items: [ITEM, event], next: "more", unavailable: [] };
  expect(ran("context.search", page)).toEqual({
    context: {
      text: `${ITEM.title}\n${ITEM.excerpt}\n\nSpring launch`,
      sources: [
        SOURCE,
        { ...SOURCE, kind: "event" as const, id: "event:e1", label: "Spring launch" },
      ],
      more: true,
      found: true,
    },
  });
  expect(ran("context.search", { items: [], unavailable: ["notes"] })).toEqual({});
  expect(ran("context.search", page, false)).toEqual({});
});

it("lists the exact version context.get opened, with its words and its state", () => {
  const document = { ...ITEM, text: "It waited for the samples.", state: "withdrawn" };
  expect(ran("context.get", document)).toEqual({
    context: {
      text: document.text,
      sources: [{ ...SOURCE, withdrawn: true as const }],
      more: false,
    },
  });
  const replaced = { ...document, state: "published", supersededBy: "note:n2" };
  expect(ran("context.get", replaced)).toMatchObject({
    context: { sources: [{ ...SOURCE, replaced: true }] },
  });
});

it("never lists a private preference", () => {
  const preference = { ...ITEM, id: "preference:1", type: "preference", text: "US" };
  expect(ran("context.get", preference)).toEqual({});
  expect(ran("context.search", { items: [preference], unavailable: [] })).toEqual({});
});
