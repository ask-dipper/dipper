// The component.* commands and a shared component's draft (concept/custom-components.md#sharing-one):
// who may share one, how apps draw it, and what publishing and removing it checks.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import type { CustomBundler } from "../apps/custom/bundler.ts";
import { ComponentBundleResult } from "../apps/components/schema.ts";
import { appWithCode } from "../apps/drafts/draft.ts";
import { DraftView } from "../apps/drafts/schema.ts";
import { CommandError } from "../errors.ts";
import { fileStore } from "../drafts/file.ts";
import { memoryDrafts } from "../drafts/store.ts";
import type { DraftStores } from "../drafts/stores.ts";
import { modelUses } from "../model-uses.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { commitAll } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";
import { answer } from "../test/result.ts";
import { validateComponents } from "../apps/components/shared.ts";
import { openDraftStores } from "./draft.ts";

const fake = salesCube();
const NAME = "workspace.ring";
const RING = `// A ring that fills toward a target.
// Use it for one number against its goal.
export default function Ring() { return <b>one</b>; }
`;
const FIELDS = {
  value: { type: "field", title: "Value", required: true },
  target: { type: "number", title: "Target", default: 10 },
};
const OPTIONS = JSON.stringify(FIELDS);
const FILES = { "index.tsx": RING, "options.json": OPTIONS };

/** An app ana owns, whose people can't open li's sales app, nor li this one. */
const ADS = `id: ads
title: Ads
owner: ana@acme.com
access: { visibility: restricted, groups: [marketing] }
datasets:
  spend: { measures: [orders.count] }
layout:
  - { id: ring, type: custom, title: Ring, source: ${NAME}, dataset: spend, options: { value: orders.count }, at: { x: 0, y: 0, w: 6, h: 8 } }
`;

const compiles: CustomBundler = async ({ files, entry }) => {
  const code = files[entry] ?? "";
  return code.includes("syntax error")
    ? Promise.reject(new CommandError("invalid_input", "The code failed to compile: line 1"))
    : Promise.resolve({ code, css: "", hash: `h${String(code.length)}` });
};

let repo: DraftsRepo;
let draftStores: DraftStores;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  draftStores = openDraftStores(memoryDrafts);
});

const contextOf = (person: string) => ({
  ...repo.as(`${person}@acme.com`),
  draftStores,
  bundleCustomApp: compiles,
});
const run = async (person: string, name: string, input: object) =>
  runCommand(name, input, contextOf(person));
const draft = async (person: string, input: object) =>
  run(person, "app.component.share", { name: NAME, ...input });
const publish = async (version: number, person = "omar") =>
  run(person, "draft.publish", { kind: "component", name: NAME, version });
const refused = (code: string, message: RegExp) => ({
  ok: false,
  error: { code, message: matching(message) },
});
const card = (more: Record<string, unknown> = {}) => ({
  op: "component.add",
  component: {
    id: "ring",
    type: "custom",
    title: "Ring",
    source: NAME,
    dataset: "totals",
    options: { value: "orders.count" },
    ...more,
  },
});
const edit = async (...ops: unknown[]) => run("li", "app.edit", { app: "sales", ops });
const inRepo = (path: string) => join(repo.repoDir, path);

async function shared(): Promise<void> {
  expect(await draft("li", { files: FILES })).toMatchObject({ ok: true, result: { version: 1 } });
  expect(await publish(1)).toMatchObject({ ok: true });
}

async function withAds(): Promise<void> {
  await mkdir(inRepo("apps/ads"), { recursive: true });
  await writeFile(inRepo("apps/ads/app.yaml"), ADS);
  await commitAll(repo.repoDir, "Add ads");
}

async function inTwoApps(): Promise<void> {
  await shared();
  await edit(card());
  expect(await run("li", "app.publish", { app: "sales" })).toMatchObject({ ok: true });
  await withAds();
}

describe("sharing an app's component", () => {
  it("takes its code from the app, publishes it in one commit, and draws it in both", async () => {
    const code = { op: "component.code", name: "ring", files: FILES };
    const own = card({ source: "components/ring/index.tsx" });
    expect(await edit(code, own)).toMatchObject({ ok: true, result: { problems: [] } });
    expect(await run("li", "app.publish", { app: "sales" })).toMatchObject({ ok: true });

    const from = { app: "sales", name: "ring" };
    expect(await draft("ana", { from })).toMatchObject(refused("not_found", /sales/));
    expect(await draft("li", { from })).toMatchObject({
      ok: true,
      result: {
        description: "A ring that fills toward a target. Use it for one number against its goal.",
        usedBy: [],
        changes: false,
        version: 1,
      },
    });
    expect(await publish(1, "li")).toMatchObject(refused("forbidden", /./));
    expect(await publish(1)).toMatchObject({ ok: true });
    const files = await git(repo.repoDir, ["show", "--name-only", "--format=%s", "HEAD"]);
    expect(files.trim().split("\n").toSorted()).toEqual([
      "",
      `Add component ${NAME}`,
      "components/ring/index.tsx",
      "components/ring/options.json",
    ]);
    expect(await run("li", "draft.list", { kind: "component" })).toMatchObject({ result: [] });
    expect(await run("sam", "app.component.list", {})).toMatchObject({
      result: [{ name: NAME, options: FIELDS }],
    });

    const swapped = await edit({ op: "component.update", id: "ring", set: { source: NAME } });
    expect(swapped).toMatchObject({ ok: true, result: { problems: [] } });
    expect(await run("li", "app.publish", { app: "sales" })).toMatchObject({ ok: true });
    expect(existsSync(inRepo("apps/sales/components/ring/index.tsx"))).toBe(false);
    await withAds();
    const bundled = async (person: string, app: string) =>
      answer(
        ComponentBundleResult,
        await run(person, "app.component.bundle", { app, component: "ring" }),
      ).hash;
    expect(await bundled("sam", "sales")).toBe(await bundled("ana", "ads"));
    // Sharing the code opens no app to anyone: li's groups can't see ads.
    expect(
      await run("li", "app.component.bundle", { app: "ads", component: "ring" }),
    ).toMatchObject(refused("not_found", /ads/));
  });

  it("keeps a draft to its author and whoever publishes", async () => {
    await draft("li", { files: FILES });
    const named = { kind: "component", name: NAME };
    expect(await run("omar", "draft.get", named)).toMatchObject({ ok: true });
    expect(await run("ana", "draft.get", named)).toMatchObject(refused("not_found", /draft/));
    expect(await draft("ana", { files: FILES })).toMatchObject(
      refused("forbidden", /Someone else is drafting workspace\.ring/),
    );
    expect(await draft("sam", { files: FILES })).toMatchObject(refused("forbidden", /./));
  });

  it("lets an author draft offline but audits a publisher changing their code", async () => {
    const author = { ...contextOf("li"), audit: undefined };
    const publisher = contextOf("omar");
    const save = { name: NAME, files: FILES };
    expect(await runCommand("app.component.share", save, author)).toMatchObject({ ok: true });
    const input = { ...save, version: 1 };
    expect(
      await runCommand("app.component.share", input, { ...publisher, audit: undefined }),
    ).toMatchObject(refused("not_set_up", /audit/));
    expect(await runCommand("app.component.share", input, publisher)).toMatchObject({ ok: true });
    expect(await publisher.audit?.list({})).toMatchObject([
      { command: "app.component.share", outcome: "done" },
    ]);
  });

  it("refuses code with no description, no entry file, a bad option, or that doesn't compile", async () => {
    const wrong: readonly (readonly [Record<string, string>, RegExp])[] = [
      [{ "index.tsx": "export default () => null;" }, /open with a comment/],
      [{ "parts/row.tsx": RING }, /needs a file index\.tsx/],
      [{ "index.tsx": RING, "options.json": "{" }, /isn't valid JSON/],
      [{ "index.tsx": `${RING}localStorage.x;` }, /browser storage/],
      [{ "index.tsx": `${RING}syntax error` }, /failed to compile/],
    ];
    for (const [files, message] of wrong) {
      expect(await draft("li", { files })).toMatchObject(refused("invalid_input", message));
    }
    expect(await draft("li", {})).toMatchObject(refused("invalid_input", /needs from, files/));
  });
});

describe("an app that draws a shared component", () => {
  it("skips an unreadable component draft as before, without opening unrelated ones", async () => {
    await shared();
    const reports: unknown[] = [];
    const dir = inRepo("drafts");
    draftStores = openDraftStores((folder, isBody) =>
      fileStore(join(dir, folder), isBody, (error) => reports.push(error)),
    );
    const folder = join(dir, "component-drafts");
    await mkdir(folder, { recursive: true });
    for (const name of [NAME, "workspace.other"]) {
      await writeFile(join(folder, `${name}.json`), "{");
    }
    expect(await edit(card())).toMatchObject({ ok: true, result: { problems: [] } });
    expect(reports).toHaveLength(1);
    expect(String(reports[0])).toContain(NAME);
  });

  it("does not save an edit or undo when the components needed for Review cannot be read", async () => {
    await shared();
    const store = draftStores.component;
    if (store === undefined) {
      throw new Error("No component store.");
    }
    const fail = (): void => {
      draftStores.component = {
        ...store,
        list: async () => Promise.reject(new Error("Unavailable")),
      };
    };
    const current = async () => (await repo.drafts.get("sales")).draft?.entries.length;
    fail();
    expect(await edit(card()).catch(String)).toContain("Unavailable");
    expect(await current()).toBeUndefined();

    draftStores.component = store;
    expect(await edit(card(), { op: "component.remove", id: "margin" })).toMatchObject({
      ok: true,
    });
    fail();
    expect(await run("li", "app.draft.undo", { app: "sales" }).catch(String)).toContain(
      "Unavailable",
    );
    expect(await current()).toBe(2);
  });

  it("looks up only the components the draft uses, once each, and sees only permitted drafts", async () => {
    await shared();
    await mkdir(inRepo("components/other"));
    await writeFile(inRepo("components/other/index.tsx"), RING);
    const changed = RING.replace("one<", "two<");
    expect(await draft("ana", { files: { "index.tsx": changed } })).toMatchObject({ ok: true });

    const store = draftStores.component;
    if (store === undefined) {
      throw new Error("No component store.");
    }
    const reads: string[] = [];
    draftStores.component = {
      ...store,
      list: async (only) => {
        reads.push(...(only ?? ["*"]));
        return store.list(only);
      },
    };
    expect(await edit({ op: "component.remove", id: "margin" })).toMatchObject({ ok: true });
    expect(reads).toEqual([]);
    expect(await edit(card(), card({ id: "second" }))).toMatchObject({
      ok: true,
      result: { problems: [] },
    });
    expect(reads).toEqual([NAME]);

    const files = async (person: string) =>
      (await appWithCode(contextOf(person), "sales", true)).files;
    const published = { [`${NAME}/index.tsx`]: RING, [`${NAME}/options.json`]: OPTIONS };
    expect(await files("li")).toEqual(published);
    expect(await files("omar")).toEqual({ ...published, [`${NAME}/index.tsx`]: changed });
    expect(reads).toEqual([NAME, NAME, NAME]);
    expect(await run("li", "app.publish", { app: "sales" })).toMatchObject({ ok: true });
    expect((await appWithCode(contextOf("omar"), "sales")).files).toEqual(published);
  });

  it("draws its author's draft in a draft, and publishes only once the component is", async () => {
    await draft("li", { files: FILES });
    const unpublished = /ring is drawn by workspace\.ring, which isn't published/;
    // The draft draws, and already says what its publish waits for.
    expect(await edit(card())).toMatchObject({
      ok: true,
      result: { problems: [matching(unpublished)], draws: true },
    });
    expect(
      await run("li", "app.component.bundle", { app: "sales", component: "ring", draft: true }),
    ).toMatchObject({ ok: true, result: { options: FIELDS } });
    expect(await run("li", "app.publish", { app: "sales" })).toMatchObject(
      refused("invalid_input", unpublished),
    );
    await publish(1);
    expect(await run("li", "app.publish", { app: "sales" })).toMatchObject({ ok: true });
  });

  it("says when there is no such component, or a column it needs isn't named", async () => {
    await edit(card());
    const view = async () =>
      answer(DraftView, await run("li", "app.draft.get", { app: "sales" })).problems;
    expect(await view()).toMatchObject([matching(/there is no such component/)]);
    await shared();
    expect(await view()).toEqual([]);
    await edit({ op: "component.update", id: "ring", set: { options: null } });
    expect(await view()).toEqual(["ring needs its option value, a column of its main dataset."]);
  });
});

describe("changing and removing one in use", () => {
  beforeEach(inTwoApps);

  it("names each app a change reaches, and counts those the person can't open", async () => {
    const patches = [{ path: "index.tsx", find: "one<", replace: "two<" }];
    expect(await draft("li", { patches })).toMatchObject({
      result: { changes: true, usedBy: ["the app sales", "one app you can't open"], version: 3 },
    });
    expect(
      await run("omar", "draft.summary", { kind: "component", name: NAME, version: 3 }),
    ).toMatchObject({
      result: {
        summary: `Changes the component ${NAME} for everyone. It changes the app ads, the app sales too.`,
      },
    });
    expect(await publish(3)).toMatchObject({ ok: true });
    expect(await readFile(inRepo("components/ring/index.tsx"), "utf8")).toContain("two");
    expect(await readFile(inRepo("components/ring/options.json"), "utf8")).toBe(OPTIONS);
  });

  it("refuses a version that stops a card that draws it", async () => {
    const more = { ...FIELDS, color_by: { type: "field", title: "Color by", required: true } };
    await draft("li", { files: { "options.json": JSON.stringify(more) } });
    expect(await publish(3)).toMatchObject(
      refused("invalid_input", /In the app ads: ring needs its option color_by.* In the app sales/),
    );
    expect(await readFile(inRepo("components/ring/options.json"), "utf8")).toBe(OPTIONS);
  });

  it("refuses to remove one an app draws, and removes one no app does", async () => {
    const remove = async () => run("omar", "app.component.unshare", { name: NAME });
    expect(await remove()).toMatchObject(
      refused("invalid_input", /is used by the app ads, the app sales\./),
    );
    await run("li", "app.edit", { app: "sales", ops: [{ op: "component.remove", id: "ring" }] });
    await run("li", "app.publish", { app: "sales" });
    await git(repo.repoDir, ["rm", "-rq", "apps/ads"]);
    await commitAll(repo.repoDir, "Remove ads");
    expect(await remove()).toMatchObject({ ok: true });
    expect(existsSync(inRepo("components/ring"))).toBe(false);
    expect(await remove()).toMatchObject(refused("not_found", /no published component/));
  });
});

describe("a shared component outside a dashboard", () => {
  const ROWS = {
    columns: [{ name: "orders.count", title: "Orders", type: "number" as const }],
    rows: [{ "orders.count": 12 }],
    truncated: false,
  };
  const chart = async (input: object, person = "sam") =>
    runCommand(
      "answer.chart",
      {
        how: "Counts the orders.",
        line: "Orders against the goal",
        source: { ref: "q3f9a1" },
        chart: input,
      },
      {
        ...contextOf(person),
        chartResult: async () =>
          Promise.resolve({ table: ROWS, asOf: "2026-11-02T09:00:00Z", note: null }),
      },
    );
  const ring = { type: "custom", source: NAME, title: "Ring" };

  it("draws a chat answer over a saved result's own columns", async () => {
    expect(await chart({ ...ring, options: { value: "orders.count" } })).toMatchObject(
      refused("not_found", /workspace\.ring/),
    );
    await shared();
    expect(await chart({ ...ring, options: { value: "orders.count" } })).toMatchObject({
      ok: true,
      result: { app: { layout: { fill: { ...ring, dataset: "answer" } } } },
    });
    expect(await chart({ ...ring, options: { value: "orders.net" } })).toMatchObject(
      refused("invalid_input", /orders\.net.*orders\.count/),
    );
    expect(await chart(ring)).toMatchObject(refused("invalid_input", /value/));
    const own = { ...ring, source: "components/ring/index.tsx" };
    expect(await chart(own)).toMatchObject(refused("invalid_input", /./));
  });

  it("compiles by name for an answer, once it is published", async () => {
    const bundle = async () => run("sam", "app.component.shared.bundle", { name: NAME });
    await draft("li", { files: FILES });
    expect(await bundle()).toMatchObject(refused("not_found", /workspace\.ring/));
    await publish(1);
    expect(await bundle()).toMatchObject({ ok: true, result: { options: FIELDS } });
  });
});

it("checks the files in the repo, and finds a metric its code names", async () => {
  await shared();
  expect(await validateComponents(repo.repoDir)).toEqual([
    { file: "components/ring/index.tsx", problems: [] },
  ]);
  await writeFile(inRepo("components/ring/index.tsx"), 'export default () => "orders.count";');
  expect(await validateComponents(repo.repoDir)).toMatchObject([
    { file: "components/ring/index.tsx", problems: [matching(/open with a comment/)] },
  ]);
  expect(await modelUses(contextOf("omar"), []).member("orders.count")).toContain(
    `the component ${NAME}`,
  );
});
