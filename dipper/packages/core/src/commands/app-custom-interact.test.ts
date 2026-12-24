import { expect, it } from "bun:test";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();
const app = "count-lab";
const owner = "omar@acme.com";
const command = "app.custom.interact";
const test = "tests/count.interaction.json";
const steps = [{ click: "Count", expect: { text: "Ready" } }];
const files = { [test]: JSON.stringify({ steps }) };

it("keeps a check with the app across publish and distinguishes drafts, missing tests and an unavailable browser", async () => {
  const repo = await draftsRepo(fake.cube);
  const run = async (input: object) => repo.run(owner, command, { app, ...input });
  expect(
    await repo.run(owner, "app.custom.create", {
      app,
      title: "Count",
      files: {
        ...files,
        "src/App.tsx": "export default function App() { return <button>Count</button> }",
      },
    }),
  ).toMatchObject({
    ok: true,
  });
  expect(await run({ test })).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await repo.run("sam@acme.com", command, { app, draft: true, test })).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(await repo.run("ana@acme.com", command, { app, draft: true, test })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await run({ test, draft: true, version: 2 })).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await run({ test, draft: true, version: 1 })).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
  expect(await repo.run(owner, "app.custom.test", { app, version: 1 })).toMatchObject({ ok: true });
  expect(
    await repo.run(owner, "app.publish", { app, version: 1, acknowledge: [test] }),
  ).toMatchObject({ ok: true });
  expect(await repo.run(owner, "app.custom.get", { app, paths: [test] })).toMatchObject({
    ok: true,
    result: { files },
  });
  expect(await run({ test })).toMatchObject({ ok: false, error: { code: "upstream" } });
  expect(await run({ test: "tests/missing.interaction.json" })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("rejects scripts, host selectors, unbounded steps and ambiguous requests before opening a browser", async () => {
  const repo = await draftsRepo(fake.cube);
  for (const invalid of [
    { steps: [{ evaluate: "1" }] },
    { steps: [{ click: "Save", selector: "body" }] },
    { steps: [{ click: "Save", expect: {} }] },
    { steps: [{ fill: "Notes", value: "x".repeat(4096) }] },
    { steps: Array.from({ length: 50 }, () => ({ click: "Next" })) },
    { test: "src/App.tsx" },
    { test: "tests/../x.interaction.json" },
    { test, steps },
    { steps, version: 1 },
  ]) {
    expect(await repo.run(owner, command, { app, ...invalid })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
});

it("rejects malformed and assertion-free saved checks without executing package code", async () => {
  const repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.custom.create", { app, title: "Count" });
  for (const body of ["{", '{"steps":[{"click":"Count"}]}', '{"steps":[{"run":"anything"}]}']) {
    await repo.run(owner, "app.custom.edit", { app, files: { [test]: body } });
    const check = await repo.run(owner, "app.custom.check", { app, draft: true });
    expect(check).toMatchObject({
      ok: true,
      result: { ok: false, problems: [expect.stringContaining(test)] },
    });
    expect(await repo.run(owner, command, { app, test, draft: true })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await repo.run(owner, "app.publish", { app })).toMatchObject({ ok: false });
  }
});

it("offers testing on Home only to people who can run it", async () => {
  const repo = await draftsRepo(fake.cube);
  const list = async (email: string) =>
    JSON.stringify(await repo.run(email, "home.offer.list", {}));
  expect(await list("sam@acme.com")).not.toContain("test-custom-app");
  expect(await list(owner)).toContain("test-custom-app");
});
