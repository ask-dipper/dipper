// Which key forms a reloaded conversation still offers.
import type { ConnectionKeyForm, Envelope } from "@dipper/core";
import { expect, it } from "bun:test";
import type { HistoryItem } from "../browser.ts";
import { refreshKeyForms } from "./key-forms.ts";

const FORM: ConnectionKeyForm = {
  id: "mail",
  title: "Mail",
  url: "https://api.mail.example/v1",
  header: "Authorization: Bearer {key}",
  reads: [],
  changes: false,
  help: "In Mail, open Settings > API keys.",
  try: { path: "/campaigns" },
  key: { set: false },
};

const shown = (connectionForm: ConnectionKeyForm): HistoryItem => ({
  type: "tool_result",
  callId: "call-1",
  ok: true,
  connectionForm,
});

/** The history once the command answers with these changes to what it was asked for. */
async function reloaded(form: ConnectionKeyForm, now: Partial<ConnectionKeyForm> | undefined) {
  const asked: unknown[] = [];
  const run = async (name: string, input: object): Promise<Envelope> => {
    asked.push([name, input]);
    return Promise.resolve(
      now === undefined
        ? { ok: false, error: { code: "forbidden", message: "No." } }
        : { ok: true, result: { ...FORM, ...now } },
    );
  };
  const history = await refreshKeyForms([shown(form), shown(form)], run);
  return { asked, history };
}

it("shows a saved key as saved, and asks once for a form shown twice", async () => {
  const key = { set: true, setBy: "omar@acme.com" };
  const { asked, history } = await reloaded(FORM, { key });
  expect(history).toEqual([shown({ ...FORM, key }), shown({ ...FORM, key })]);
  const { id, key: _key, ...details } = FORM;
  expect(asked).toEqual([["connection.key.form", { connection: id, ...details }]]);
});

it("drops a form once other details were saved, or the person may not save one", async () => {
  const step: HistoryItem = { type: "tool_result", callId: "call-1", ok: true };
  const moved = await reloaded(FORM, { replaces: "https://api.other.example" });
  expect(moved.history).toEqual([step, step]);
  expect((await reloaded(FORM, undefined)).history).toEqual([step, step]);
});
