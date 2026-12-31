import { describe, expect, it } from "bun:test";
import { newSubjectId } from "../repo/subject.ts";
import {
  besideDocument,
  eventDocument,
  eventProblem,
  eventToSave,
  isTitleDerived,
  savedEvent,
} from "./document.ts";
import type { EventBody } from "./document.ts";
import { memoryEvents, type EventSave } from "./store.ts";

const LAUNCH: EventBody = {
  type: "launch",
  title: "Spring launch: day #1",
  dates: { start: "2027-03-10", end: "2027-03-11" },
  scope: { sales_channel: ["Online store", "yes"] },
  link: "https://acme.com/spring",
  topics: ["Spring collection"],
  aliases: ["Spring drop"],
};
const AT = "2027-01-01T00:00:00.000Z";
const maya = { person: null, email: "maya@acme.com", at: AT };
const saveOf = (body: EventBody): EventSave => ({
  ...{ slug: "spring", version: 0, body, reporter: maya, operation: null },
  actor: { person: null, email: "maya@acme.com" },
});

describe("an event's document", () => {
  it("is complete with no body, and says eventType beside the document's own type", () => {
    expect(
      eventDocument({ type: "launch", title: "Spring launch", dates: { start: "2027-03-10" } }),
    ).toEqual({
      value:
        "---\ntype: event\ntitle: Spring launch\neventType: launch\ndates:\n  start: 2027-03-10\n---\n",
    });
  });

  it.each(["", "\n# Why\n\n- One\n> Two\n---\nfoo: bar\n---\n", "  a\r\nb  \n\n"])(
    "reads back what it wrote, body included: %j",
    (text) => {
      const body = text === "" ? LAUNCH : { ...LAUNCH, text };
      expect(savedEvent(eventToSave(body), besideDocument(body), "spring")).toEqual(body);
    },
  );

  it("keeps who may see the event out of the document", () => {
    const body = { ...LAUNCH, access: { groups: ["executives"] } };
    expect(eventToSave(body)).not.toContain("executives");
    expect(savedEvent(eventToSave(body), besideDocument(body), "spring")).toEqual(body);
  });

  it("says who the event is for and whether it is always given", () => {
    const body: EventBody = {
      ...LAUNCH,
      ...{ activation: "always", audience: { admins: true, groups: ["finance"] } },
      alwaysFor: { roles: ["editor"] },
    };
    expect(eventToSave(body)).toContain("activation: always");
    expect(besideDocument(body)).toEqual({ dates: LAUNCH.dates });
    expect(savedEvent(eventToSave(body), besideDocument(body), "spring")).toEqual(body);
  });

  it.each([
    "type: note",
    "type: event\ntype: event",
    "type: event\naccess: { groups: [marketing] }",
    "type: event\nid: spring",
  ])("refuses a header with %j", (first) => {
    const rest = "title: Spring\neventType: launch\ndates: { start: 2027-03-10 }";
    expect(() =>
      savedEvent(`---\n${first}\n${rest}\n---\n`, besideDocument(LAUNCH), "spring"),
    ).toThrow("can't be read");
  });

  it("shows an older title as it was, and flags one that had to change", () => {
    const titled = (title: string) => ({
      ...{ type: "launch" as const, title, dates: { start: "2027-03-10" } },
    });
    expect(savedEvent(null, titled("# 1 sale"), "spring").title).toBe("# 1 sale");
    expect(isTitleDerived(null, titled("# 1 sale"))).toBe(false);
    expect(savedEvent(null, titled(" Spring\nlaunch "), "spring").title).toBe("Spring launch");
    expect(isTitleDerived(null, titled(" Spring\nlaunch "))).toBe(true);
    expect(savedEvent(null, titled("  "), "spring").title).toBe("spring");
  });
});

it("matches the current calendar day and recording instant, including both ends", async () => {
  const store = memoryEvents(() => new Date(AT));
  const first = await store.save(saveOf(LAUNCH));
  if (first === undefined) {
    throw new Error("Expected the event to be saved.");
  }
  expect(await store.list({ window: { from: "2027-03-11", since: AT, until: AT } })).toEqual([
    first,
  ]);
  expect(await store.list({ window: { from: "2027-03-12" } })).toEqual([]);
  expect(await store.list({ window: { to: "2027-03-09" } })).toEqual([]);
  expect(await store.list({ window: { since: "2027-01-01T00:00:00.001Z" } })).toEqual([]);
});

it("keeps each version of an event, the newest first, and its removal", async () => {
  const store = memoryEvents(() => new Date(AT));
  const first = await store.save(saveOf(LAUNCH));
  if (first === undefined) {
    throw new Error("Expected the event to be saved.");
  }
  const moved = { ...LAUNCH, dates: { start: "2027-03-12" }, text: "Samples were late." };
  const at = { id: first.id, expectedRevision: first.revision };
  const second = await store.save({ ...saveOf(moved), ...at, version: 1 });
  expect(await store.save({ ...saveOf(LAUNCH), ...at, version: 1 })).toBeUndefined();
  const { body: _body, ...removal } = saveOf(moved);
  await store.remove({
    ...{ ...removal, id: first.id, version: 2, expectedRevision: second?.revision ?? "" },
  });
  const other = await store.save({ ...saveOf(LAUNCH), slug: "summer" });
  expect(await store.list()).toEqual(other === undefined ? [] : [other]);
  expect((await store.list({ history: true })).map(({ slug, version }) => [slug, version])).toEqual(
    [
      ["summer", 1],
      ["spring", 3],
      ["spring", 2],
      ["spring", 1],
    ],
  );
  expect(await store.list({ history: true, id: first.id })).toMatchObject([
    { version: 3, removed: true, body: null },
    { version: 2, removed: false, body: moved },
    { version: 1, removed: false, body: LAUNCH },
  ]);
  expect(await store.list({ history: true, id: newSubjectId() })).toEqual([]);
});

describe("what is wrong with a saved event", () => {
  const OLD = { type: "launch", title: "Spring launch", dates: { start: "2027-03-10" } };
  const row = (body: unknown, more: object = {}) => ({
    ...{ slug: "spring", body, document: null, reported_at: "2027-01-01", ...more },
  });
  const documented = (body: EventBody) =>
    row(besideDocument(body), { document: eventToSave(body) });

  it("is nothing for a good one, with or without a document", () => {
    const limited = { ...LAUNCH, text: "Why.", access: { groups: ["marketing"] } };
    expect(eventProblem(row(OLD), [])).toBeUndefined();
    expect(eventProblem(documented(limited), ["marketing"])).toBeUndefined();
    const audience = { groups: ["marketing"] };
    expect(eventProblem(documented({ ...LAUNCH, audience }), ["marketing"])).toBeUndefined();
    expect(eventProblem(documented({ ...LAUNCH, audience }), [])).toBe("unknown_group");
  });

  it.each<[string, unknown]>([
    ["bad_shape", null],
    ["bad_shape", "Private"],
    ["bad_shape", {}],
    ["bad_shape", { ...OLD, type: "Private" }],
    ["bad_shape", { ...OLD, private: "Private" }],
    ["bad_shape", { ...OLD, scope: { channel: [] } }],
    ["bad_shape", { ...OLD, link: "ftp://private" }],
    ["bad_shape", { ...OLD, type: "Private", dates: { start: "2027-02-30" } }],
    ["bad_date", { ...OLD, dates: { start: "2027-02-30" } }],
    ["bad_date", { ...OLD, dates: { start: "2027-03-10", end: "Private" } }],
    ["end_before_start", { ...OLD, dates: { start: "2027-03-10", end: "2027-03-09" } }],
    ["blank_words", { ...OLD, title: "" }],
    ["blank_words", { ...OLD, scope: { channel: [" "] } }],
    ["unknown_group", { ...OLD, access: { groups: ["marketing", "Private"] } }],
    ["title_derived", { ...OLD, title: "Spring\nlaunch" }],
    ["title_derived", { ...OLD, title: "  " }],
    // What stops it from being used comes before a title to look at.
    [
      "end_before_start",
      { ...OLD, title: " a", dates: { start: "2027-03-10", end: "2027-03-09" } },
    ],
  ])("is %s in an older one, whatever it says: %j", (code, body) => {
    expect(eventProblem(row(body), ["marketing"])).toBe(code);
  });

  it("reports a calendar index that disagrees with the saved header", () => {
    const event = documented(LAUNCH);
    const shifted = { dates: { start: "2027-03-12" } };
    expect(eventProblem({ ...event, body: shifted }, [])).toBe("index_mismatch");
  });

  it("is a code for a bad ID, report day or document too", () => {
    expect(eventProblem(row(OLD, { slug: "Private Launch" }), [])).toBe("bad_id");
    expect(eventProblem(row(OLD, { reported_at: "2027-02-30" }), [])).toBe("bad_date");
    expect(eventProblem(row({}, { document: "Private" }), [])).toBe("unreadable_document");
    expect(eventProblem(row(OLD, { document: eventToSave(LAUNCH) }), [])).toBe("bad_shape");
    const { document } = documented(LAUNCH);
    const ends = { ...LAUNCH, dates: { start: "2027-03-10", end: "2027-03-09" } };
    expect(eventProblem(documented(ends), [])).toBe("end_before_start");
    expect(eventProblem(row({}, { document: `${String(document)} \n` }), [])).toBe("blank_words");
    const long = `${String(document)}${"a".repeat(20_001)}`;
    expect(eventProblem(row({}, { document: long }), [])).toBe("too_long");
  });
});
