import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import type { Capture } from "../apps/render.ts";
import { draftsRepo, type DraftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const WEB = "http://127.0.0.1:5173";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

/** Draws the app as a person, and keeps what each drawing asks for. */
const drawer =
  (repo: DraftsRepo, app: string, captures: Capture[]) => async (email: string, draft?: boolean) =>
    runCommand(
      "view.screenshot",
      { app, ...(draft === true ? { draft } : {}) },
      {
        ...repo.as(email),
        webUrl: WEB,
        capture: async (capture) => {
          captures.push(capture);
          return Promise.resolve(JPEG);
        },
      },
    );

it("keeps unpublished custom drafts private and draws the published version by default", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const owner = "omar@acme.com";
  const app = "sales-lab";
  expect(
    await repo.run(owner, "app.create", { kind: "custom", app, title: "Sales Lab" }),
  ).toMatchObject({
    ok: true,
  });
  const draw = drawer(repo, app, captures);
  expect(await draw("sam@acme.com", true)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await draw(owner)).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(captures).toEqual([]);
  expect(
    await repo.run(owner, "draft.publish", { kind: "app", name: app, version: 1 }),
  ).toMatchObject({ ok: true });
  expect(await draw(owner)).toMatchObject({ ok: true });
  expect(captures[0]?.url).toBe(`${WEB}/apps/sales-lab?customCapture=published&as=omar%40acme.com`);
});

it("draws a dashboard's draft for an editor, and the published app by default", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const draw = drawer(repo, "sales", captures);
  expect(await draw("li@acme.com", true)).toMatchObject({
    ok: false,
    error: { code: "not_found", message: "Weekly sales has no draft." },
  });
  expect(
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      version: 0,
      ops: [{ op: "component.update", id: "orders", set: { title: "All orders" } }],
    }),
  ).toMatchObject({ ok: true });
  expect(await draw("li@acme.com", true)).toMatchObject({ ok: true });
  expect(await draw("li@acme.com")).toMatchObject({ ok: true });
  expect(captures.map(({ url }) => url)).toEqual([
    `${WEB}/apps/sales?summaryCached=1&as=li%40acme.com&summaryDraft=1`,
    `${WEB}/apps/sales?summaryCached=1&as=li%40acme.com`,
  ]);
});

it("takes steps before a custom app's picture, and refuses them for a dashboard", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const owner = "omar@acme.com";
  await repo.run(owner, "app.create", { kind: "custom", app: "sales-lab", title: "Sales Lab" });
  const draw = async (input: object) =>
    runCommand("view.screenshot", input, {
      ...repo.as(owner),
      webUrl: WEB,
      capture: async (capture) => {
        captures.push(capture);
        return Promise.resolve(JPEG);
      },
    });
  const steps = [{ click: "Open card" }];
  expect(await draw({ app: "sales-lab", draft: true, steps })).toMatchObject({ ok: true });
  expect(await draw({ app: "sales-lab", draft: true })).toMatchObject({ ok: true });
  expect(captures.map(({ before }) => typeof before)).toEqual(["function", "undefined"]);
  expect(await draw({ app: "sales", steps })).toMatchObject({
    ok: false,
    error: {
      code: "invalid_input",
      message: "Only a custom app takes steps before its picture.",
    },
  });
});

it("pictures one slide of a deck, and says to when the deck is too long for one picture", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const li = "li@acme.com";
  const ids = Array.from({ length: 9 }, (_, index) => `p${String(index + 1)}`);
  await repo.run(li, "app.create", { kind: "slides", app: "deck", title: "Deck" });
  const ops = ids.map((id) => ({ op: "slide.add", slide: { id, elements: [] } }));
  expect(await repo.run(li, "app.edit", { app: "deck", ops })).toMatchObject({ ok: true });
  const draw = async (input: object) =>
    runCommand(
      "view.screenshot",
      { app: "deck", draft: true, ...input },
      {
        ...repo.as(li),
        webUrl: WEB,
        capture: async (capture) => {
          captures.push(capture);
          return Promise.resolve(JPEG);
        },
      },
    );
  const named: unknown = expect.stringContaining("p9");
  expect(await draw({})).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: named },
  });
  expect(await draw({ slide: "gone" })).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(captures).toEqual([]);
  expect(await draw({ slide: "p9" })).toMatchObject({ ok: true });
  expect(new URL(captures[0]?.url ?? WEB).searchParams.get("slide")).toBe("p9");
});
