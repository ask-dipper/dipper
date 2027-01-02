// Sharing an app with people by name: what each level opens, whatever the person's role
// (concept/access.md#what-groups-and-scopes-control).
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const LI = "li@acme.com";
// A viewer, who no longer sees the sales app through a group.
const SAM = "sam@acme.com";
const RENAME = { op: "component.update", id: "orders", set: { title: "All orders" } };

/** The sales app, which only li and admins see. */
async function privateSales(): Promise<DraftsRepo> {
  const repo = await draftsRepo(fake.cube);
  await repo.run(LI, "app.set", { app: "sales", visibility: "restricted", groups: [] });
  return repo;
}

const share = async (repo: DraftsRepo, people: object[], more: object = {}) =>
  repo.run(LI, "app.set", { app: "sales", people, ...more });

const edit = async (repo: DraftsRepo, email: string) =>
  repo.run(email, "app.edit", { app: "sales", version: 0, ops: [RENAME] });

it("opens the app to a person by name, and only edits for one shared with to edit", async () => {
  const repo = await privateSales();
  expect(await repo.run(SAM, "app.get", { app: "sales" })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await share(repo, [{ email: "Sam@acme.com", can: "view" }])).toMatchObject({
    ok: true,
    result: {
      groups: [],
      people: [{ email: SAM, can: "view" }],
      restricted: [],
    },
  });
  expect(await repo.run(SAM, "app.get", { app: "sales" })).toMatchObject({
    ok: true,
    result: { can: { edit: false, comment: false, setVisibility: false } },
  });
  expect(await edit(repo, SAM)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await repo.run(SAM, "draft.get", { kind: "app", name: "sales" })).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});

it("lets a viewer shared with to edit change and publish that app, and nothing else", async () => {
  const repo = await privateSales();
  await share(repo, [{ email: SAM, can: "edit" }]);
  expect(await edit(repo, SAM)).toMatchObject({ ok: true });
  expect(await repo.run(SAM, "draft.list", {})).toMatchObject({
    ok: true,
    result: [{ kind: "app", name: "sales" }],
  });
  expect(
    await repo.run(SAM, "draft.publish", { kind: "app", name: "sales", version: 1 }),
  ).toMatchObject({ ok: true });
  for (const [name, input] of [
    ["app.set", { app: "sales", people: [] }],
    ["app.set", { app: "sales", title: "Mine" }],
    ["app.remove", { app: "sales", confirm: true }],
    ["app.create", { kind: "dashboard", app: "mine", title: "Mine" }],
    ["draft.get", { kind: "metric", name: "orders.count" }],
    ["version.restore", { kind: "metric", name: "orders.count", commit: "3f2a91c" }],
  ] as const) {
    expect(await repo.run(SAM, name, input)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  }
  await repo.run(LI, "app.set", { app: "sales", locked: true });
  expect(await edit(repo, SAM)).toMatchObject({ ok: false, error: { code: "forbidden" } });
});

it("keeps an editor shared with to view from editing", async () => {
  const repo = await privateSales();
  const ana = "ana@acme.com";
  expect(await share(repo, [{ email: ana, can: "view" }])).toMatchObject({
    result: {
      restricted: [
        `${ana} sees "Restricted" in place of orders.cogs, which their groups and scopes don't show.`,
      ],
    },
  });
  expect(await edit(repo, ana)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  await share(repo, [{ email: ana, can: "edit" }]);
  expect(await edit(repo, ana)).toMatchObject({ ok: true });
});

it("keeps the people when only its groups change, and its groups when only the people do", async () => {
  const repo = await privateSales();
  await share(repo, [{ email: SAM, can: "comment" }]);
  expect(
    await repo.run(LI, "app.set", { app: "sales", visibility: "restricted", groups: ["finance"] }),
  ).toMatchObject({ ok: true, result: { people: [{ email: SAM, can: "comment" }] } });
  const emptied = await share(repo, []);
  expect(emptied).toMatchObject({ ok: true });
  expect(emptied).not.toHaveProperty("result.people");
});

it("shares only with people access.yaml lists, each once", async () => {
  const repo = await privateSales();
  const refused = { ok: false, error: { code: "invalid_input" } };
  expect(await share(repo, [{ email: "gone@acme.com", can: "view" }])).toMatchObject(refused);
  const twice = [
    { email: SAM, can: "view" },
    { email: "SAM@acme.com", can: "edit" },
  ];
  expect(await share(repo, twice)).toMatchObject(refused);
});

it("lets only people shared with to comment or edit comment on a deck", async () => {
  const repo = await privateSales();
  await repo.run(LI, "app.create", { kind: "slides", app: "deck", title: "Deck" });
  await repo.run(LI, "app.edit", {
    app: "deck",
    ops: [{ op: "slide.add", slide: { id: "s9", elements: [] } }],
  });
  const { version } = await repo.drafts.get("deck");
  expect(await repo.run(LI, "draft.publish", { kind: "app", name: "deck", version })).toMatchObject(
    { ok: true },
  );
  const box = { x: 10, y: 10, w: 100, h: 100 };
  const comment = async () =>
    repo.run(SAM, "app.slides.comments.add", {
      app: "deck",
      anchor: { kind: "region", slideId: "s9", box, elementIds: [] },
      text: "Tighten this",
    });
  await repo.run(LI, "app.set", { app: "deck", people: [{ email: SAM, can: "view" }] });
  expect(await comment()).toMatchObject({ ok: false, error: { code: "forbidden" } });
  await repo.run(LI, "app.set", { app: "deck", people: [{ email: SAM, can: "comment" }] });
  expect(await comment()).toMatchObject({ ok: true });
});

it("offers a viewer the draft commands, which check the app they name", async () => {
  const repo = await privateSales();
  expect(
    await runCommand("app.edit", { app: "sales", version: 0, ops: [RENAME] }, repo.as(SAM)),
  ).toMatchObject({ ok: false, error: { code: "not_found" } });
});
