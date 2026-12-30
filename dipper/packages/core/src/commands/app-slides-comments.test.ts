// A deck's comments follow who can open the deck (concept/slides.md#comments-and-collaboration).
import { beforeEach, expect, it } from "bun:test";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const cube = salesCube();
const LI = "li@acme.com";
const SAM = "sam@acme.com"; // A viewer in finance.
const ANA = "ana@acme.com"; // An editor in marketing.
const DECK = "board-review";
const REFUSED = { ok: false, error: { code: "not_found" } };

const THREAD = {
  id: "c_1",
  appId: DECK,
  anchor: { kind: "element", slideId: "s1", elementId: "cover_title" },
  status: "open",
  createdAt: "2026-12-30T15:00:00Z",
  messages: [
    { id: "m_1", author: "Li", role: "person", text: "Too early?", at: "2026-12-30T15:00:00Z" },
  ],
};
const COMMENTS = { ok: true, result: { threads: [THREAD] } };

let repo: DraftsRepo;

const list = async (email: string) => repo.run(email, "app.slides.comments.list", { app: DECK });
const save = async (email: string, threads: readonly object[]) =>
  repo.run(email, "app.slides.comments.save", { app: DECK, threads });
const ok = async (name: string, input: object): Promise<void> => {
  const outcome = await repo.run(LI, name, { app: DECK, ...input });
  if (!outcome.ok) {
    throw new Error(`${name} failed: ${outcome.error.message}`);
  }
};
const create = async () => ok("app.create", { title: "Board review", slides: true });

beforeEach(async () => {
  repo = await draftsRepo(cube.cube);
  await create();
  await ok("app.slides.comments.save", { threads: [THREAD] });
});

it("keeps a published deck's comments to the people who can see it", async () => {
  await ok("app.publish", { version: 1 });
  await ok("app.set", { visibility: "restricted", groups: ["finance"] });
  expect(await list(ANA)).toMatchObject(REFUSED);
  expect(await save(ANA, [])).toMatchObject(REFUSED);
  expect(await list(SAM)).toMatchObject(COMMENTS);
  const resolved = { ...THREAD, status: "resolved" };
  expect(await save(SAM, [resolved])).toMatchObject({ ok: true });
  expect(await list(LI)).toMatchObject({ ok: true, result: { threads: [resolved] } });
});

it("keeps an unpublished deck's comments to the editors who can open its draft", async () => {
  for (const email of [ANA, SAM]) {
    expect(await list(email)).toMatchObject(REFUSED);
    expect(await save(email, [])).toMatchObject(REFUSED);
  }
  expect(await list(LI)).toMatchObject(COMMENTS);
});

it("starts a new deck without the comments of a discarded one with its ID", async () => {
  await ok("app.discard", {});
  expect(await list(LI)).toMatchObject(REFUSED);
  await create();
  expect(await list(LI)).toEqual({ ok: true, result: { threads: [] } });
});

it("refuses an app that isn't there, or isn't a deck", async () => {
  const at = async (app: string) => repo.run(LI, "app.slides.comments.save", { app, threads: [] });
  expect(await at("nowhere")).toMatchObject(REFUSED);
  expect(await at("sales")).toMatchObject({ ok: false, error: { code: "invalid_input" } });
});
