// A conversation's approval mode: what a new one starts in, and what a workspace without the
// decision model offers (concept/commands.md). auto-allow.test.ts covers one from before modes.
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Judge } from "../hooks/judge.ts";
import { testAgent } from "../test/fixtures.ts";
import { ApprovalRefused } from "../errors.ts";

const MAYA = "maya@acme.com";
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

const modeOf = async (agent: Awaited<ReturnType<typeof start>>, id: string) =>
  (await agent.get(MAYA, id))?.approval;

it("refuses Auto without a decision model, on create and on change", async () => {
  const agent = await start(undefined, false);
  expect(await rejectionOf(agent.create(MAYA, { approval: "auto" }))).toBeInstanceOf(
    ApprovalRefused,
  );
  expect(await agent.list(MAYA)).toEqual([]);
  const { id } = await agent.create(MAYA, { approval: "manual" });
  expect(await rejectionOf(agent.setApproval(MAYA, id, "auto"))).toBeInstanceOf(ApprovalRefused);
  expect(await modeOf(agent, id)).toBe("manual");
  await agent.close();
});
