// What a card's code may ask Dipper for: only what its own capabilities name.
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { CustomComponent } from "@dipper/core/browser";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  closePage,
  component,
  draw,
  frame,
  last,
  openPage,
} from "../../../../../test/client/custom-card.tsx";
import type { Api } from "../../../api.ts";
import { navigate } from "../../../navigation/location.tsx";
import { refusal } from "./card-requests.ts";

beforeEach(openPage);
afterEach(closePage);

const RECORD = {
  id: "n1",
  version: 1,
  data: { text: "Call Ann" },
  createdBy: "li@acme.com",
  createdAt: "2026-11-18T14:00:00Z",
  updatedBy: "li@acme.com",
  updatedAt: "2026-11-18T14:00:00Z",
};
const PREVIEW = {
  app: "sales",
  appTitle: "Sales",
  command: "routine.create",
  description: "Makes a routine",
  summary: "Makes a routine",
  details: "routine.create",
  input: {},
  role: "viewer" as const,
  canApprove: true,
};
const CAPABLE: CustomComponent = {
  ...component,
  capabilities: { tables: ["notes"], actions: ["routine.create"] },
};

/** Draws the card and asks as its code does. */
async function asking(calls: Partial<Api>, more: Partial<Parameters<typeof draw>[0]> = {}) {
  draw({ card: CAPABLE, calls, ...more });
  const card = await frame();
  card.say({ type: "dipper:hello" });
  let made = 0;
  return async (method: string, payload: unknown = {}) => {
    made += 1;
    const id = `call_${String(made)}`;
    card.say({ type: "dipper:request", id, method, payload });
    return waitFor(() => {
      const answer = last(card.sent, "dipper:response");
      expect(answer?.["id"]).toBe(id);
      return answer;
    });
  };
}

describe("refusal", () => {
  const all = {
    id: "ring",
    capabilities: {
      preferences: true,
      tables: ["notes"],
      functions: ["score"],
      actions: ["routine.create" as const],
    },
  };
  it.each([
    ["user.current", {}],
    ["preferences.set", { key: "tab", value: 1 }],
    ["tables.insert", { table: "notes", record: {} }],
    ["function", { name: "score" }],
    ["actions.request", { command: "routine.create" }],
  ])("lets a card make the %s call its capabilities name", (method, payload) => {
    expect(refusal(all, { method, payload })).toBeUndefined();
    expect(refusal({ id: "ring" }, { method, payload })).toContain("it can only draw");
  });

  it.each([
    ["tables.find", { table: "salaries" }],
    ["tables.find", undefined],
    ["function", { name: "other" }],
    ["actions.request", { command: "app.create" }],
    ["query", { query: {} }],
    ["dataset", { dataset: "totals" }],
    ["navigate", { path: "/" }],
  ])("refuses %s for anything else", (method, payload) => {
    expect(refusal(all, { method, payload })).toBeString();
  });
});

it("runs a call the card may make, and hands its code the answer", async () => {
  const insertAppRecord = vi.fn(async () => Promise.resolve(RECORD));
  const ask = await asking({ insertAppRecord });
  const record = { text: "Call Ann" };
  expect(await ask("tables.insert", { table: "notes", record })).toMatchObject({
    ok: true,
    result: RECORD,
  });
  expect(insertAppRecord).toHaveBeenCalledWith("sales", "notes", record, false);
});

it("keeps what a draft's card saves in the draft", async () => {
  const insertAppRecord = vi.fn(async () => Promise.resolve(RECORD));
  const ask = await asking({ insertAppRecord }, { draft: true });
  await ask("tables.insert", { table: "notes", record: {} });
  expect(insertAppRecord).toHaveBeenCalledWith("sales", "notes", {}, true);
});

it("refuses a call another card's capabilities would allow, before any command runs", async () => {
  const insertAppRecord = vi.fn(async () => Promise.resolve(RECORD));
  const ask = await asking({ insertAppRecord }, { card: component });
  expect(await ask("tables.insert", { table: "notes", record: {} })).toMatchObject({ ok: false });
  expect(insertAppRecord).not.toHaveBeenCalled();
});

it("runs an action only once the person approves it", async () => {
  const runCustomAction = vi.fn(async () =>
    Promise.resolve({ app: "sales", command: "routine.create", result: { id: "r1" } }),
  );
  const previewCustomAction = vi.fn(async () => Promise.resolve(PREVIEW));
  const ask = await asking({ runCustomAction, previewCustomAction });
  const first = ask("actions.request", { command: "routine.create" });
  fireEvent.click(await screen.findByRole("button", { name: /cancel/iu }));
  expect(await first).toMatchObject({ ok: false, error: "Action cancelled by user." });
  expect(runCustomAction).not.toHaveBeenCalled();
  const again = ask("actions.request", { command: "routine.create" });
  fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
  expect(await again).toMatchObject({ ok: true, result: { id: "r1" } });
  expect(runCustomAction).toHaveBeenCalledTimes(1);
});

it("only reads while Dipper takes a picture of the page", async () => {
  navigate("/?summaryCapture=1");
  const insertAppRecord = vi.fn(async () => Promise.resolve(RECORD));
  const findAppRecords = vi.fn(async () => Promise.resolve({ records: [RECORD], total: 1 }));
  const ask = await asking({ insertAppRecord, findAppRecords });
  expect(await ask("tables.find", { table: "notes" })).toMatchObject({ ok: true });
  expect(await ask("tables.insert", { table: "notes", record: {} })).toMatchObject({ ok: false });
  expect(insertAppRecord).not.toHaveBeenCalled();
});
