import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { contextFor, runCommand, WorkingKey } from "@dipper/core";
import { NoteDetail, WorkingNotes } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { answerAfter, runs, testAgent } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { rulesFirst } from "../test/rules-first.ts";

const shared = sharedRepoAndCube();
const me = "sam@acme.com",
  other = "maya@acme.com";
const next = "Compare processing dates";
const lead = { topic: "Refunds", next, date: "2026-11-13", evidence: ["app:weekly-sales"] };
const secret = "Words only in the original transcript";
async function open() {
  const dataDir = await mkdtemp(join(tmpdir(), "private-lead-"));
  const config = {
    repoDir: shared.repoDir,
    dataDir,
    cube: { apiUrl: shared.cube.apiUrl, secret: "test" },
  };
  const clock = { now: new Date("2026-11-19T14:00:00Z") };
  const now = () => clock.now;
  const { agent, faux } = await testAgent({ ...config, apiUrl: shared.cube.apiUrl, clock: now });
  const { id } = await agent.create(me);
  const ctx = {
    ...(await contextFor(config, me, { name: "web", via: "session" })),
    now,
    conversations: async () => agent.list(me),
  };
  async function list() {
    const r = await runCommand("working.list", {}, ctx);
    if (!r.ok || !Value.Check(WorkingNotes, r.result)) {
      throw new Error("No list");
    }
    return r.result;
  }
  async function save() {
    const answer = await runCommand("working.save", lead, {
      ...ctx,
      surface: { name: "chat" },
      origin: { conversation: id },
    });
    if (!answer.ok || !Value.Check(WorkingKey, answer.result)) {
      throw new Error("Failed to create a lead");
    }
    return answer.result;
  }
  return { agent, faux, clock, ctx, id, list, save };
}
it("asks to leave a seven-day lead, resumes it in a different chat, and never appends it to that transcript", async () => {
  const { agent, faux, id, list, ctx, save } = await open();
  try {
    const seen: Message[][] = [];
    faux.setResponses(rulesFirst([runs("working.save", lead, "save"), answerAfter(seen)]));
    await agent.send(me, id, { text: secret });
    await agent.idle(me, id);
    expect(JSON.stringify((await agent.get(me, id))?.questions)).toContain("seven days");
    expect(await list()).toEqual([]);
    await agent.answer(me, id, "write-save", [{ question: 0, picked: ["Allow"] }]);
    await agent.idle(me, id);
    const [item] = await list();
    if (!item) {
      throw new Error("The allowed lead is missing.");
    }
    expect(item.conversation).toBe(id);
    expect(
      await runCommand("working.remove", { id: item.id, version: item.version }, ctx),
    ).toMatchObject({ ok: true });
    faux.setResponses([answerAfter(seen)]);
    await agent.send(me, id, { text: "Please continue." });
    await agent.idle(me, id);
    expect(JSON.stringify(seen.at(-1))).not.toContain(lead.date);
    const working = await save();
    const fresh = await agent.create(me);
    faux.setResponses([answerAfter(seen), answerAfter(seen)]);
    await agent.send(me, fresh.id, { text: "Resume this investigation.", working });
    await agent.idle(me, fresh.id);
    const prompt = JSON.stringify(seen.at(-1));
    expect(prompt).toContain(next);
    expect(prompt).toContain("2026-11-13");
    expect(prompt).not.toContain(secret);
    expect(JSON.stringify(await agent.get(me, fresh.id))).not.toContain(next);
    await agent.send(me, fresh.id, { text: "What else?" });
    await agent.idle(me, fresh.id);
    expect(JSON.stringify(seen.at(-1))).not.toContain(next);
    const another = await agent.create(other);
    expect(
      (await rejectionOf(agent.send(other, another.id, { text: "Resume.", working }))).message,
    ).toMatch(/no longer available/u);
  } finally {
    await agent.close();
  }
});
it("allows a topic request only while its lead and evidence still exist and does not keep the tool result", async () => {
  const { agent, faux, clock, save } = await open();
  try {
    const working = await save();
    const seen: Message[][] = [];
    const fresh = await agent.create(me);
    faux.setResponses(
      rulesFirst([
        runs("working.resume", { topic: "Refunds" }, "resume"),
        answerAfter(seen),
        answerAfter(seen),
      ]),
    );
    await agent.send(me, fresh.id, { text: "Resume my refund investigation." });
    await agent.idle(me, fresh.id);
    expect(JSON.stringify(seen.at(-1))).toContain(next);
    clock.now = new Date("2026-11-26T14:00:00Z");
    await agent.send(me, fresh.id, { text: "Show my orders." });
    await agent.idle(me, fresh.id);
    expect(JSON.stringify(seen.at(-1))).not.toContain(next);
    expect(
      (await rejectionOf(agent.send(me, fresh.id, { text: "Resume.", working }))).message,
    ).toMatch(/no longer available/u);
  } finally {
    await agent.close();
  }
});
it("clears a removed conversation’s leads and private notes except independently referenced approved notes", async () => {
  const { agent, id, save, list, ctx } = await open();
  try {
    const working = await save();
    async function add(home: string, title: string) {
      const r = await runCommand(
        "note.save",
        {
          title,
          body: "Check the date",
          home,
          type: "Decision",
          days: 7,
          onChange: false,
          inclusion: "Always include",
        },
        ctx,
      );
      if (!r.ok || !Value.Check(NoteDetail, r.result)) {
        throw new Error("Expected a note.");
      }
      return r.result.id;
    }
    const home = `conversation:${id}`;
    const deleted = await add(home, "Only here"),
      kept = await add(home, "Referenced"),
      from = await add("personal", "Elsewhere");
    expect(await runCommand("note.link", { from, to: kept }, ctx)).toMatchObject({ ok: true });
    expect(await agent.remove(other, id)).toBe(false);
    expect(await list()).toHaveLength(1);
    expect(await agent.remove(me, id)).toBe(true);
    expect(await list()).toEqual([]);
    const fresh = await agent.create(me);
    expect(
      (await rejectionOf(agent.send(me, fresh.id, { text: "Resume.", working }))).message,
    ).toMatch(/no longer available/u);
    expect(await runCommand("note.get", { id: deleted }, ctx)).toMatchObject({ ok: false });
    expect(await runCommand("note.get", { id: kept }, ctx)).toMatchObject({
      result: {
        home: "standalone",
        private: true,
        inclusion: "Reference",
        reviewReason:
          "The original item was deleted. Check who can read this note. It now uses Reference so it won’t apply to every chat.",
      },
    });
  } finally {
    await agent.close();
  }
});
