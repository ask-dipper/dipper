// A sign-in lent to a routine the workspace owns (concept/mcp-servers.md#a-lent-sign-in): it reads
// with it, changes things only as whoever says yes, and stops as its lender or its work changes.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { identityIn } from "../access/access.ts";
import type { Context } from "../command.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { memoryMcpChoices } from "../mcp/choices.ts";
import { mcpAddresses } from "../mcp/oauth.ts";
import { mcpRecords } from "../mcp/records.ts";
import { liveMcpServers } from "../mcp/service.ts";
import { runCommand } from "../registry.ts";
import { RoutineView } from "../routines/schema.ts";
import { lenderGone } from "../routines/workspace.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fail } from "../test/databases.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { HELPDESK, Helpdesk } from "../test/mcp.ts";
import { answer } from "../test/result.ts";
import { fakeRunner } from "../test/routines.ts";

const OMAR = "omar@acme.com";
const MAYA = "maya@acme.com";
const SEEN = JSON.stringify([HELPDESK, "person"]);
const WEEKLY = { name: "Tickets", schedule: "0 9 * * 1", prompt: "Read last week's tickets." };
const fake = salesCube();

/** Omar's routine, handed to the workspace, and a helpdesk that Omar and Maya are signed in to. */
async function setup() {
  const repoDir = await clientRepo(true);
  const stores = memoryStores(fail);
  const desk = new Helpdesk({});
  const mcp = liveMcpServers({
    records: mcpRecords(memoryKeychain(), sealWith("a secret only this test uses, 32 chars")),
    fetch: desk.fetch,
    addresses: mcpAddresses("https://dipper.acme.com"),
  });
  const as = async (email: string, more: Partial<Context> = {}): Promise<Context> => {
    const access = await readFile(join(repoDir, "access.yaml"), "utf8");
    const { person, principalId } = identityIn(access, email);
    return {
      ...{ ...fake.as(OMAR, repoDir), ...stores, mcp, mcpChoices: memoryMcpChoices() },
      ...{ person, principalId, routineRunner: fakeRunner() },
      surface: { name: "web", via: "session" },
      ...more,
    };
  };
  const run = async (email: string, name: string, input: object, more?: Partial<Context>) =>
    runCommand(name, input, await as(email, more));
  await run(OMAR, "mcp.server.add", { server: "helpdesk", title: "Helpdesk", url: HELPDESK });
  for (const email of [OMAR, MAYA]) {
    const started = await run(email, "mcp.signin.start", { server: "helpdesk", page: "mcp" });
    const url = /"url":"([^"]+)"/u.exec(JSON.stringify(started))?.[1] ?? "";
    expect(await run(email, "mcp.signin.finish", desk.agree(url))).toMatchObject({ ok: true });
  }
  const { id } = answer(RoutineView, await run(OMAR, "routine.create", WEEKLY));
  const handOver = async (lend: string[] = []) =>
    answer(
      RoutineView,
      await run(OMAR, "routine.transfer", { id, role: "viewer", groups: ["finance"], lend }),
    );
  const call = async (tool: string, more: Partial<Context> = {}) =>
    run(
      `routine:${id}`,
      "mcp.call",
      { server: "helpdesk", tool, arguments: {} },
      { surface: { name: "chat" }, ...more },
    );
  const lent = async () => (await stores.routines.get(id))?.workspace?.lent;
  return { repoDir, mcp, stores, run, id, handOver, call, lent };
}

const refused = (words: string) => {
  const message: unknown = expect.stringContaining(words);
  return { ok: false, error: { code: "forbidden", message } };
};

it("reads with a sign-in only once someone lent it theirs", async () => {
  const { call, handOver, id, lent, run } = await setup();
  await handOver();
  expect(await call("search_tickets")).toMatchObject(refused("Nobody has lent this routine"));
  const lend = { id, server: "helpdesk", lend: true };
  expect(await run(MAYA, "routine.lend", lend)).toMatchObject({ ok: true });
  expect(await lent()).toEqual({ helpdesk: MAYA });
  expect(await call("search_tickets")).toMatchObject({ ok: true });
  // Only its lender takes it back.
  expect(await run(OMAR, "routine.lend", { ...lend, lend: false })).toMatchObject({ ok: false });
  expect(await run(MAYA, "routine.lend", { ...lend, lend: false })).toMatchObject({ ok: true });
  expect(await call("search_tickets")).toMatchObject(refused("Nobody has lent this routine"));
});

it("changes nothing there unless someone says yes, and then as them", async () => {
  const { call, handOver, run } = await setup();
  await handOver(["helpdesk"]);
  // Even where the workspace lets changes run unasked.
  await run(OMAR, "mcp.limit.set", { server: "helpdesk", changes: "allow" });
  expect(await call("reply_ticket")).toMatchObject(refused("asks first"));
  expect(await call("reply_ticket", { approvedBy: MAYA, confirmed: SEEN })).toMatchObject({
    ok: true,
  });
});

it("stops using it once someone else changes what the routine does", async () => {
  const { handOver, id, lent, run } = await setup();
  await handOver(["helpdesk"]);
  expect(await run(MAYA, "routine.update", { id, schedule: "0 8 * * 1" })).toMatchObject({
    ok: true,
  });
  expect(await lent()).toEqual({ helpdesk: OMAR });
  expect(await run(OMAR, "routine.update", { id, prompt: "Read them all." })).toMatchObject({
    ok: true,
  });
  expect(await lent()).toEqual({ helpdesk: OMAR });
  expect(await run(MAYA, "routine.update", { id, prompt: "Read the DMs." })).toMatchObject({
    ok: true,
  });
  expect(await lent()).toEqual({});
});

it("knows when its lender signed out", async () => {
  const { handOver, id, mcp, repoDir, run, stores } = await setup();
  await handOver(["helpdesk"]);
  const gone = async () => {
    const routine = await stores.routines.get(id);
    return routine && lenderGone({ repoDir, mcp }, routine);
  };
  expect(await gone()).toBeUndefined();
  await run(OMAR, "mcp.signout", { server: "helpdesk" });
  expect(await gone()).toContain("Lend it yours in its chat");
});

it("knows when its lender may no longer use the server", async () => {
  const { handOver, id, mcp, repoDir, stores } = await setup();
  await handOver(["helpdesk"]);
  const file = join(repoDir, "mcp.yaml");
  const access = join(repoDir, "access.yaml");
  await writeFile(file, `${await readFile(file, "utf8")}  users: { people: [], groups: [] }\n`);
  const routine = await stores.routines.get(id);
  const gone = async () => routine && lenderGone({ repoDir, mcp }, routine);
  // Omar is a developer, who always may.
  expect(await gone()).toBeUndefined();
  const text = await readFile(access, "utf8");
  const lower = text.replace(/(omar@acme\.com[\s\S]*?role: )developer/u, "$1editor");
  expect(lower).not.toBe(text);
  await writeFile(access, lower);
  expect(await gone()).toContain("Lend it yours in its chat");
});
