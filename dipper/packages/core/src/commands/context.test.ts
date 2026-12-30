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

it("refuses untitled brand context before writing even the first version", async () => {
  const store = memoryBrandContext();
  const as = await setup(store);
  expect(await runCommand("brand.publish", { text: "We sell tents." }, as())).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(await store.latest()).toBeUndefined();
});

it("lets every surface that can publish change a text with no contacts to overwrite", async () => {
  const as = await setup();
  for (const surface of surfaces) {
    const text = `Use [email] in the ${surface.name} template.`;
    expect(
      await runCommand("brand.publish", { title: "Our company", text }, { ...as(), surface }),
    ).toMatchObject({
      ok: true,
      result: { text },
    });
  }
});

it("keeps every version, for admins alone, and warns about numbers that go stale", async () => {
  const as = await setup();
  const text = "We sell tents. Wholesale is 40% of revenue.";
  const warnings = [expect.stringContaining('"40%"')];
  const publish = async (email?: string) =>
    runCommand("brand.publish", { title: "Our company", text }, as(email));
  expect(await publish("li@acme.com")).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await publish()).toMatchObject({ ok: true, result: { text, warnings } });
  const read = await runCommand("brand.get", {}, as("sam@acme.com"));
  expect(read).toMatchObject({ ok: true, result: { text, warnings } });
  expect(await runCommand("brand.history", {}, as())).toMatchObject({
    result: {
      versions: [
        { version: 2, text, by: "maya@acme.com" },
        { version: 1, text: "We sell tents.", by: null },
      ],
    },
  });
  expect(await runCommand("brand.history", {}, as("sam@acme.com"))).toMatchObject({ ok: false });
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
  expect(
    await runCommand("brand.publish", { title: "Our company", text: "Mine." }, as()),
  ).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect((await store.latest())?.text).toBe("Theirs.");
});

it("keeps other names unless supplied, and reads the old untitled version", async () => {
  const as = await setup();
  const publish = async (input: object) => runCommand("brand.publish", input, as());
  expect(await runCommand("brand.get", {}, as())).toMatchObject({
    result: { title: "Brand context", text: "We sell tents." },
  });
  const named = { title: "About Acme", topics: ["Company"], aliases: ["Acme Outdoors"] };
  expect(await publish({ ...named, text: "We sell tents." })).toMatchObject({ result: named });
  expect(await publish({ title: named.title, text: "We sell tents and stoves." })).toMatchObject({
    result: { ...named, text: "We sell tents and stoves." },
  });
  await publish({ title: named.title, text: "Tents.", topics: [] });
  const read = await runCommand("brand.get", {}, as());
  expect(read).toMatchObject({ result: { title: "About Acme", aliases: ["Acme Outdoors"] } });
  expect(read).not.toHaveProperty("result.topics");
  for (const bad of [{ title: " " }, { title: "Two\nlines" }, { topics: ["A", "A"] }]) {
    expect(await publish({ title: named.title, ...bad, text: "Tents." })).toMatchObject({
      ok: false,
    });
  }
  expect(await runCommand("brand.history", {}, as())).toMatchObject({
    result: { versions: { length: 4 } },
  });
});

it("refuses to replace contact details in the brand context's title", async () => {
  const as = await setup();
  const input = { title: "Ask hello@acme.com", text: "Tents." };
  expect(await runCommand("brand.publish", input, as())).toMatchObject({ ok: true });
  const masked = { title: "Ask [email]", text: "Tents." };
  const chat = { ...as(), surface: { name: "chat" as const } };
  expect(await runCommand("brand.publish", masked, chat)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
});
