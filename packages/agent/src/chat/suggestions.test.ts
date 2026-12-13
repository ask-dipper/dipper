import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { contextFor, runCommand, Suggestion } from "@dipper/core";
import { NoteDetail } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { answerAfter, runs, testAgent } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { rulesFirst } from "../test/rules-first.ts";

const shared = sharedRepoAndCube();
const owner = "maya@acme.com",
  reader = "sam@acme.com";
const proposed = {
  home: "app:weekly-sales",
  title: "Clearing rule",
  type: "Observation",
  body: "Clear refunds nightly.",
  days: 1,
  inclusion: "Always include",
  onChange: false,
};

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), "ctx-approval-"));
  const config = {
    repoDir: shared.repoDir,
    dataDir,
    cube: { apiUrl: shared.cube.apiUrl, secret: "test" },
  };
  const clock = { now: new Date("2026-11-20T00:00:00Z") };
  const now = () => clock.now;
  const ctx = { ...(await contextFor(config, owner, { name: "web", via: "session" })), now };
  const { agent, faux } = await testAgent({ ...config, apiUrl: shared.cube.apiUrl, clock: now });
  async function ask() {
    const seen: Message[][] = [];
    const { id } = await agent.create(reader);
    faux.setResponses([answerAfter(seen)]);
    await agent.send(reader, id, {
      text: "What is happening?",
      page: { app: { id: "weekly-sales", title: "Weekly sales" } },
    });
    await agent.idle(reader, id);
    return JSON.stringify(seen);
  }
  return { agent, faux, clock, ctx, ask };
}
it("waits for human approval and checks a shared note on every new chat after approval, expiry and revocation", async () => {
  const { agent, faux, clock, ctx, ask } = await setup();
  try {
    const result = await runCommand(
      "suggestion.propose",
      { proposed, source: "Ledger", reason: "Explain the daily change." },
      ctx,
    );
    if (!result.ok || !Value.Check(Suggestion, result.result)) {
      throw new Error("Proposal missing");
    }
    const { id, audience } = result.result;
    expect(await ask()).not.toContain(proposed.title);
    const args = {
      id,
      wording: { ...proposed, body: "Settlement happens each evening." },
      audience,
    };
    const chat = await agent.create(owner);
    faux.setResponses(rulesFirst([runs("suggestion.approve", args, "confirm")]));
    await agent.send(owner, chat.id, { text: "Please remember that." });
    await agent.idle(owner, chat.id);
    expect(JSON.stringify((await agent.get(owner, chat.id))?.questions)).toContain(
      "Settlement happens each evening.",
    );
    expect(await ask()).not.toContain(proposed.title);
    const saved = await runCommand("suggestion.approve", args, ctx);
    if (!saved.ok || !Value.Check(NoteDetail, saved.result)) {
      throw new Error("Approval failed");
    }
    const first = await ask();
    expect(first).toContain(args.wording.body);
    expect(first).not.toContain(proposed.body);
    expect(first).toContain("Unverified");
    const verified = await runCommand(
      "note.verify",
      { id: saved.result.id, version: 1, evidence: "Checked the reconciliation." },
      ctx,
    );
    expect(verified.ok).toBe(true);
    expect(await ask()).toContain("Checked the reconciliation.");
    clock.now = new Date("2026-11-21T00:00:00Z");
    const after = await ask();
    expect(after).toContain("Stale");
    expect(after).not.toContain(args.wording.body);
    expect(
      (
        await runCommand(
          "app.set",
          { app: "weekly-sales", visibility: "restricted", groups: [] },
          ctx,
        )
      ).ok,
    ).toBe(true);
    expect(await ask()).not.toContain(proposed.title);
  } finally {
    await agent.close();
  }
});
it("keeps the inline review but does not send a dismissed proposal back through the same chat", async () => {
  const { agent, faux, ctx } = await setup();
  try {
    const seen: Message[][] = [];
    const { id } = await agent.create(owner);
    faux.setResponses(
      rulesFirst([
        runs(
          "suggestion.propose",
          { proposed, source: "Ledger", reason: "Explain the daily change." },
          "propose",
        ),
        answerAfter(seen, "Please review it."),
        answerAfter(seen, "Continuing."),
      ]),
    );
    await agent.send(owner, id, { text: "Suggest an observation for review." });
    await agent.idle(owner, id);
    const transcript = JSON.stringify(await agent.get(owner, id));
    const key = /suggestion:[\da-f-]{36}/u.exec(transcript)?.[0];
    expect(key).toBeDefined();
    expect(await runCommand("suggestion.dismiss", { id: key }, ctx)).toMatchObject({ ok: true });
    await agent.send(owner, id, { text: "What next?" });
    await agent.idle(owner, id);
    expect(JSON.stringify(seen.at(-1))).toContain("Please review it.");
    expect(JSON.stringify(seen.at(-1))).not.toContain(proposed.body);
  } finally {
    await agent.close();
  }
});
