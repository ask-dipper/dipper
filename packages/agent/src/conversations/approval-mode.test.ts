// A conversation's approval mode: what a new one starts in, what one from before modes reads as,
// and what a workspace without the decision model offers (concept/commands.md).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Judge } from "../hooks/judge.ts";
import { testAgent } from "../test/fixtures.ts";
import { ApprovalRefused } from "../errors.ts";
import { effectiveApproval } from "./approval-mode.ts";

const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";
const judge: Judge = async () => Promise.resolve({ allow: false });

/** An agent on this file's conversations, or in memory, with or without the decision model. */
async function start(file: string | undefined, hasJudge: boolean) {
  const { agent } = await testAgent({
    repoDir: "fixtures/client",
    apiUrl: "http://localhost",
    file,
    judge: hasJudge ? judge : undefined,
  });
  return agent;
}

/** A file each agent opens the same saved conversations from, as a server does on restart. */
async function savedStore(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "dipper-approval-"));
  onTestFinished(async () => rm(folder, { recursive: true, force: true }));
  return join(folder, "pi.sqlite");
}

const modeOf = async (agent: Awaited<ReturnType<typeof start>>, id: string) =>
  (await agent.get(MAYA, id))?.approval;

it("offers Auto, and starts in it, only with a decision model", async () => {
  const withJudge = await start(undefined, true);
  expect(withJudge.approvals()).toEqual({ default: "auto", modes: ["manual", "auto", "all"] });
  const without = await start(undefined, false);
  expect(without.approvals()).toEqual({ default: "manual", modes: ["manual", "all"] });
  await withJudge.close();
  await without.close();
});

it("saves the default when the conversation is made, so a key added later doesn't change it", async () => {
  const file = await savedStore();
  const without = await start(file, false);
  const { id } = await without.create(MAYA);
  expect(await modeOf(without, id)).toBe("manual");
  await without.close();
  const withJudge = await start(file, true);
  expect(await modeOf(withJudge, id)).toBe("manual");
  const made = await withJudge.create(MAYA);
  expect(await modeOf(withJudge, made.id)).toBe("auto");
  await withJudge.close();
});

it("enforces a saved Auto as Manual without a decision model, and as Auto again with one", async () => {
  const file = await savedStore();
  const first = await start(file, true);
  const auto = await first.create(MAYA);
  const manual = await first.create(MAYA, { approval: "manual" });
  const all = await first.create(MAYA, { approval: "all" });
  await first.close();
  const without = await start(file, false);
  expect(await modeOf(without, auto.id)).toBe("manual");
  expect(await modeOf(without, manual.id)).toBe("manual");
  expect(await modeOf(without, all.id)).toBe("all");
  expect((await without.get(MAYA, auto.id))?.approvals).toEqual(["manual", "all"]);
  await without.close();
  const again = await start(file, true);
  expect(await modeOf(again, auto.id)).toBe("auto");
  expect(await modeOf(again, manual.id)).toBe("manual");
  expect(await modeOf(again, all.id)).toBe("all");
  await again.close();
});

it("reads a conversation from before modes as Auto with a decision model and Manual without", () => {
  expect(effectiveApproval(undefined, true)).toBe("auto");
  expect(effectiveApproval(undefined, false)).toBe("manual");
});

it("refuses Auto without a decision model, on create and on change", async () => {
  const agent = await start(undefined, false);
  expect(await rejectionOf(agent.create(MAYA, { approval: "auto" }))).toBeInstanceOf(
    ApprovalRefused,
  );
  expect(await agent.list(MAYA)).toEqual([]);
  const { id } = await agent.create(MAYA, { approval: "all" });
  expect(await rejectionOf(agent.setApproval(MAYA, id, "auto"))).toBeInstanceOf(ApprovalRefused);
  expect(await modeOf(agent, id)).toBe("all");
  await agent.close();
});

it("lets only the owner change the mode", async () => {
  const agent = await start(undefined, true);
  const { id } = await agent.create(MAYA);
  await agent.setApproval(MAYA, id, "all");
  expect(await modeOf(agent, id)).toBe("all");
  expect(await rejectionOf(agent.setApproval(SAM, id, "manual"))).toMatchObject({
    name: "ConversationNotFound",
  });
  expect(await modeOf(agent, id)).toBe("all");
  await agent.close();
});
