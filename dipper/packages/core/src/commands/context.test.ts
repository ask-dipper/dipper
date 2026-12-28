import { expect, it } from "bun:test";
import { memoryBrandContext } from "../brand-context.ts";
import type { Surface } from "../calls/caller.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";

const surfaces: Surface[] = [
  { name: "web", via: "session" },
  { name: "cli", via: "process", scope: "write" },
  { name: "chat" },
  { name: "mcp", scope: "write" },
  { name: "schedule" },
];
const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

async function setup(brandContext = memoryBrandContext("We sell tents.")) {
  const repoDir = await clientRepo(false);
  return (email = "maya@acme.com") => ({ ...contextIn(repoDir, email, CUBE), brandContext });
}

it("lets every surface that can publish change a text with no contacts to overwrite", async () => {
  const as = await setup();
  for (const surface of surfaces) {
    const text = `Use [email] in the ${surface.name} template.`;
    expect(await runCommand("context.publish", { text }, { ...as(), surface })).toMatchObject({
      ok: true,
      result: { text },
    });
  }
});

it("keeps every version, for admins alone, and warns about numbers that go stale", async () => {
  const as = await setup();
  const text = "We sell tents. Wholesale is 40% of revenue.";
  const warnings = [expect.stringContaining('"40%"')];
  const publish = async (email?: string) => runCommand("context.publish", { text }, as(email));
  expect(await publish("li@acme.com")).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await publish()).toMatchObject({ ok: true, result: { text, warnings } });
  const read = await runCommand("context.get", {}, as("sam@acme.com"));
  expect(read).toMatchObject({ ok: true, result: { text, warnings } });
  expect(await runCommand("context.history", {}, as())).toMatchObject({
    result: {
      versions: [
        { version: 2, text, by: "maya@acme.com" },
        { version: 1, text: "We sell tents.", by: null },
      ],
    },
  });
  expect(await runCommand("context.history", {}, as("sam@acme.com"))).toMatchObject({ ok: false });
});

it("refuses to replace a version its writer hasn't read", async () => {
  const store = memoryBrandContext("We sell tents.");
  const as = await setup({
    ...store,
    latest: async () => {
      const read = await store.latest();
      await store.publish({ text: "Theirs.", by: "nia@acme.com", replaces: read?.version ?? 0 });
      return read;
    },
  });
  expect(await runCommand("context.publish", { text: "Mine." }, as())).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect((await store.latest())?.text).toBe("Theirs.");
});
