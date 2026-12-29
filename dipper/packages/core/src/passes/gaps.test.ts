import { beforeEach, expect, it } from "bun:test";
import { memoryInbox } from "../inbox/store.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { memoryFeedback, type Gap } from "../feedback/feedback.ts";
import { sendGaps } from "./gaps.ts";

const DEV = "dev@acme.com";
const repoDir = await fixtureRepo();

let feedback = memoryFeedback();
let inbox = memoryInbox();
beforeEach(() => {
  feedback = memoryFeedback();
  inbox = memoryInbox();
});

const pass = async (at = "2026-12-20T10:01:00.000Z") =>
  sendGaps({ feedback, inbox }, { repoDir, now: new Date(at) });

let calls = 0;
async function report(missing: string, more: Partial<Gap> = {}): Promise<void> {
  calls += 1;
  await feedback.reportGap({
    ...{ at: "2026-12-20T10:00:00.000Z", person: "sam@acme.com", conversation: "c1" },
    ...{ call: `call-${String(calls)}`, missing, ...more },
  });
}

it("tells the workspace's developers once, not support, and never says who asked", async () => {
  await report("No metric for customer acquisition cost.");
  expect(await pass()).toBe(1);
  expect(await pass()).toBe(0);
  const [row] = await inbox.list(DEV);
  expect(row).toMatchObject({
    ...{ source: "gap", subject: "No metric for customer acquisition cost." },
    ...{ unread: true, needsAnswer: false },
  });
  const id = row?.id ?? "";
  const item = await inbox.get(DEV, id);
  expect(JSON.stringify(item)).not.toContain("sam@acme.com");
  for (const other of ["support@dipper.dev", "maya@acme.com", "sam@acme.com"]) {
    expect(await inbox.list(other)).toEqual([]);
  }
});

it("points the developer's chat at the item, without putting its words in their message", async () => {
  await report("No metric for customer acquisition cost.");
  await pass();
  const [row] = await inbox.list(DEV);
  const id = row?.id ?? "";
  const ask = (await inbox.get(DEV, id))?.messages[0]?.offer?.ask;
  expect(ask).toContain(id);
  expect(ask).not.toContain("acquisition");
});

it("counts the same thing phrased another way on one item, and leaves it in Done", async () => {
  await report("No metric for customer acquisition cost.");
  await pass();
  const [first] = await inbox.list(DEV);
  await inbox.mark(DEV, { id: first?.id ?? "", done: true });
  await report("There is no customer acquisition costs metric", {
    ...{ person: "priya@acme.com", at: "2026-12-21T10:00:00.000Z" },
  });
  expect(await pass("2026-12-21T10:01:00.000Z")).toBe(1);
  const rows = await inbox.list(DEV);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: first?.id, done: true, updatedAt: first?.updatedAt });
  const item = await inbox.get(DEV, first?.id ?? "");
  expect(item?.messages[0]?.text).toContain("Asked for 2 times by 2 people");
});

it("keeps other gaps apart, even when they differ by a short word", async () => {
  await report("No revenue for the US.");
  await report("No revenue for the UK.");
  expect(await pass()).toBe(2);
});

it("leaves out gaps from before an upgrade, but counts them once asked for again", async () => {
  await report("No returns by reason.", { at: "2026-11-20T10:00:00.000Z" });
  expect(await pass()).toBe(0);
  await report("No returns by reason.");
  expect(await pass()).toBe(1);
  const [row] = await inbox.list(DEV);
  const item = await inbox.get(DEV, row?.id ?? "");
  expect(item?.messages[0]?.text).toContain("Asked for 2 times by 1 person");
});
