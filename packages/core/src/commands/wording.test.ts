import { expect, it, vi } from "bun:test";
import Type from "typebox";
import { answer } from "../test/result.ts";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { memoryLedger } from "../usage/memory.ts";
import { NoteDetail } from "../notes/schema.ts";
import { Overview } from "../notes/overview-schema.ts";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { findPerson } from "../access/access.ts";
import { ACCESS, NOW } from "./client-repo.ts";
import type { Context } from "../command.ts";

const id = "app:sales";
const model = "faux/small";
const usage = {
  inputTokens: 120,
  outputTokens: 28,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 1,
};
const output = { text: "A view of sales over time.", usage };
const State = Type.Object({
  state: Type.String(),
  text: Type.Optional(Type.String()),
  cached: Type.Optional(Type.Boolean()),
});
async function setup() {
  const fixture = await libraryFixture();
  const ledger = memoryLedger();
  const generate = vi
    .fn<(name: string, data: string) => Promise<typeof output>>()
    .mockResolvedValue(output);
  const alert = vi.fn();
  const options = {
    models: { primary: "faux/primary", overview: model },
    writer: { available: () => true, generate, alert },
    ledger,
    caps: { fairUseUsd: 1, ceilingUsd: 2 },
  };
  const wording = async (who = "sam", extra: Partial<Context> = {}, key?: string) =>
    answer(
      State,
      await fixture.call(
        who,
        "note.wording",
        { id, ...(key === undefined ? {} : { evidenceKey: key }) },
        { ...options, ...extra },
      ),
    );
  return { ...fixture, options, wording, generate, ledger, alert };
}
it("invalidates cached contact details when a direct data scope is revoked", async () => {
  const { call, wording, repoDir, generate } = await setup();
  const path = join(repoDir, "access.yaml");
  const access = ACCESS.replace("sam@acme.com,", "sam@acme.com, scopes: [pii],");
  const contact = "buyer@store.test";
  const note = answer(
    NoteDetail,
    await call("li", "note.save", { ...decision(), body: `Check ${contact}` }),
  );
  await call("li", "note.verify", { id: note.id, version: 1, evidence: "Settlements", days: 1 });
  await writeFile(path, access);
  generate.mockResolvedValueOnce({ text: `Contact ${contact}`, usage });
  const scoped = { person: findPerson(access, "sam@acme.com") };
  expect((await wording("sam", scoped)).text).toContain(contact);
  expect(generate.mock.calls[0]?.[1]).toContain(contact);
  await writeFile(path, ACCESS);
  const next = await wording("sam");
  expect(next).toMatchObject({ cached: false, state: "Ready" });
  expect(next.text).not.toContain(contact);
  expect(generate.mock.calls[1]?.[1]).not.toContain(contact);
});

it("keeps the facts when disabled, unpriced, unavailable or capped, charging failed completions without fallback", async () => {
  const { call, wording, generate, ledger, options, alert } = await setup();
  expect(await wording("sam", { models: { primary: "faux/large" } })).toMatchObject({
    state: "Disabled",
  });
  expect(
    await wording("sam", { writer: { ...options.writer, available: () => false } }),
  ).toMatchObject({ state: "Unavailable" });
  expect(await wording("sam", { caps: { fairUseUsd: 0, ceilingUsd: 0 } })).toMatchObject({
    state: "Capped",
  });
  expect(generate).not.toHaveBeenCalled();
  generate.mockResolvedValueOnce({ text: "", usage });
  expect(await wording()).toMatchObject({ state: "Unavailable" });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(ledger.runs()).toMatchObject([{ person: "sam@acme.com", model, costUsd: 1 }]);
  expect(alert).toHaveBeenCalledTimes(2);
  const view = answer(Overview, await call("sam", "note.overview", { id }, options));
  expect(view.definition).toContain("Weekly sales");
  expect(generate).toHaveBeenCalledTimes(1);
});
it("charges once across parallel requests and equal surfaces, masks contacts, omits stale claims and detects relevant edits", async () => {
  const { call, wording, generate, ledger, options } = await setup();
  const note = answer(
    NoteDetail,
    await call("li", "note.save", {
      ...decision(),
      body: "Check buyer@store.test before counting returns.",
    }),
  );
  await call("li", "note.verify", { id: note.id, version: 1, evidence: "Settlements", days: 1 });
  const facts = answer(Overview, await call("sam", "note.overview", { id }, options));
  const pair = await Promise.all([wording(), wording()]);
  expect(pair).toMatchObject([
    { state: "Ready", text: output.text },
    { state: "Ready", text: output.text },
  ]);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0]?.[0]).toBe(model);
  const input = generate.mock.calls[0]?.[1];
  expect(input).toContain("Check [email]");
  expect(input).not.toContain("buyer@");
  expect(await wording("sam", { surface: { name: "chat" } })).toMatchObject({ cached: true });
  const later = { now: () => new Date(Date.parse(NOW) + 2 * 86400000) };
  expect(await wording("sam", later, facts.evidenceKey)).toMatchObject({ state: "Changed" });
  expect(await wording("sam", later)).toMatchObject({ cached: false });
  expect(generate.mock.calls[1]?.[1]).not.toContain("counting returns");
  expect(ledger.runs()).toHaveLength(2);
  expect(await wording("li")).toMatchObject({ state: "Capped" });
  expect(await wording("sam", later)).toMatchObject({ cached: true });
  await call("li", "note.remove", { id: note.id, version: 2 });
  expect(await wording("sam", later)).toMatchObject({ state: "Capped" });
  expect(generate).toHaveBeenCalledTimes(2);
});
it("discards generated words if the source becomes private during the call, even on a cache hit for the same person", async () => {
  const { call, generate, options } = await setup();
  generate.mockImplementationOnce(async () => {
    await call("li", "app.set", { app: "sales", visibility: "restricted", groups: [] });
    return output;
  });
  const answerNow = async () => call("sam", "note.wording", { id }, options);
  expect(await answerNow()).toMatchObject({ ok: false });
  expect(JSON.stringify(await answerNow())).not.toContain(output.text);
  expect(generate).toHaveBeenCalledTimes(1);
});
it("never shows a previous result after losing access or another person's cached wording", async () => {
  const { call, wording, generate, options } = await setup();
  expect(await wording()).toMatchObject({ state: "Ready" });
  generate.mockResolvedValueOnce({ text: "An editor's view.", usage });
  expect(await wording("li")).toMatchObject({ text: "An editor's view." });
  await call("li", "app.set", { app: "sales", visibility: "restricted", groups: [] });
  expect(await call("sam", "note.wording", { id }, options)).toMatchObject({ ok: false });
});
