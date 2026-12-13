import { expect, it } from "bun:test";
import { libraryFixture, type LibraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { RequestPreview, RequestView } from "../discover/request-schema.ts";
import { checklists, templatesFor } from "../discover/collection-store.ts";
import { changeLibrary } from "../library/db.ts";
import { Checklist } from "../discover/collection-schema.ts";
import { ExampleView } from "../discover/example-schema.ts";
import { onlyMe } from "../discover/share-schema.ts";
import { Listing } from "../discover/schema.ts";
const template = { id: "collection:stock" };
const owner = "sam";
async function first(call: LibraryFixture["call"]) {
  return answer(Checklist, await call(owner, "collection.start", template));
}
it("starts a separate private copy each time and links back without showing another person's work", async () => {
  const { call } = await libraryFixture();
  const plan = answer(Checklist, await call(owner, "collection.get", template));
  expect(plan).toMatchObject({ started: false, total: 3, verified: 0 });
  expect(plan.steps[0]?.permission).toMatch(/editor/i);
  const started = await first(call);
  const other = await first(call);
  expect(other.id).not.toBe(started.id);
  const linked = answer(
    Listing,
    await call(owner, "catalogue.get", { id: "template:cover" }),
  ).collections?.map((c) => c.id);
  expect(linked).toContain(template.id);
  expect(linked).toContain(started.id);
  expect(JSON.stringify(await call("li", "catalogue.get", { id: "template:cover" }))).not.toContain(
    started.id,
  );
  for (const name of ["collection.get", "collection.start", "catalogue.get"]) {
    expect(await call("li", name, { id: started.id })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  }
  expect(await call(owner, "collection.start", { id: started.id })).toMatchObject({ ok: false });
});
it("opens the most recently started checklist first regardless of randomly assigned IDs", async () => {
  const { call, as } = await libraryFixture();
  const ctx = as(owner);
  const plan = templatesFor(ctx).find((row) => row.id === template.id);
  if (!plan) {
    throw new Error("Missing collection");
  }
  const row = { version: 1, owner: ctx.person.email, template: plan };
  changeLibrary(ctx, (db) => {
    const earlier = "started:zzz";
    checklists.put(db, earlier, { ...row, id: earlier, at: "2026-11-12T12:00:00Z", choices: [] });
    const later = "started:aaa";
    checklists.put(db, later, {
      ...row,
      id: later,
      at: "2026-11-14T12:00:00Z",
      choices: [{ action: "Skip", item: "example:buy" }],
    });
  });
  const view = answer(Checklist, await call(owner, "collection.get", template));
  expect(view.copies.map((copy) => copy.id)).toEqual(["started:aaa", "started:zzz"]);
  expect(await call(owner, "catalogue.get", template)).toMatchObject({
    result: { status: "0 of 2 verified", checklist: { started: "started:aaa" } },
  });
});

it("projects only included results and the current reader’s latest checks onto Explore", async () => {
  const { call } = await libraryFixture();
  const { id } = await first(call);
  const step = "template:cover";
  const choice = answer(
    Checklist,
    await call(owner, "collection.change", { id, version: 1, action: "Reuse", step, app: "sales" }),
  );
  const skipped = answer(
    Checklist,
    await call(owner, "collection.change", {
      id,
      version: choice.version,
      action: "Skip",
      step: "example:buy",
    }),
  );
  const read = async (who: string) =>
    answer(Listing, await call(who, "catalogue.get", template)).checklist;
  const stock = { title: "Stock cover", category: "App templates", verified: false } as const;
  const warning = { title: "Low stock warning", category: "Alerts", verified: false } as const;
  const steps = [stock, warning];
  expect(await read(owner)).toEqual({ started: id, steps });
  answer(
    Checklist,
    await call(owner, "collection.verify", {
      id,
      version: skipped.version,
      step,
      evidence: "The private check used today's figures.",
    }),
  );
  expect(await read(owner)).toEqual({
    started: id,
    steps: [{ ...stock, verified: true }, warning],
  });
  const second = await read("li");
  expect(second?.started).toBeUndefined();
  expect(second?.steps.map((s) => s.verified)).toEqual([false, false, false]);
  expect(await read(owner)).not.toEqual(second);
});

it("restores accepted choices, requests and evidence in a new chat and reopens without counting setup", async () => {
  const { call } = await libraryFixture();
  let list = await first(call);
  const { id } = list;
  const read = async () =>
    answer(Checklist, await call(owner, "collection.get", { id }, { surface: { name: "chat" } }));
  const change = async (step: string, action: string, app?: string) =>
    call(owner, "collection.change", {
      id,
      version: list.version,
      step,
      action,
      ...(app !== undefined ? { app } : {}),
    });
  const check = async (step: string, evidence: string) =>
    call(owner, "collection.verify", { id, version: list.version, step, evidence });
  expect(await change("template:cover", "Skip")).toMatchObject({ ok: false });
  expect(await check("example:low", "Too early")).toMatchObject({ ok: false });
  list = answer(Checklist, await change("template:cover", "Reuse", "sales"));
  expect(list.markdown).toContain("Weekly sales");
  expect(list.verified).toBe(0);
  list = answer(Checklist, await change("example:buy", "Skip"));
  expect(list.total).toBe(2);
  const dependency = "Inventory";
  const { audience } = answer(RequestPreview, await call(owner, "request.preview", { dependency }));
  const request = answer(RequestView, await call(owner, "request.send", { dependency, audience }));
  expect(await change("example:low", "Set up")).toMatchObject({ ok: false });
  list = answer(Checklist, await check("template:cover", "Matched the cover figures."));
  expect(list.markdown).toContain("Waiting on developer");
  expect(list.markdown).toContain("Skipped");
  expect(list.markdown).toContain("Matched the cover figures.");
  expect(list).toMatchObject({ verified: 1, total: 2, complete: false });
  expect(await read()).toEqual(list);
  expect(
    await call("omar", "request.fulfil", {
      id: request.id,
      version: request.version,
      evidence: "Inventory populated.",
    }),
  ).toMatchObject({ ok: true });
  list = await read();
  expect(list.verified).toBe(1);
  expect(list.markdown).toContain("Inventory populated.");
  expect(await check("example:low", "Before setup")).toMatchObject({ ok: false });
  list = answer(Checklist, await change("example:low", "Set up"));
  expect(list.complete).toBe(false);
  expect(await check("example:low", "  ")).toMatchObject({ ok: false });
  list = answer(Checklist, await check("example:low", "The test identified the right products."));
  expect(list).toMatchObject({ verified: 2, total: 2, complete: true });
  expect(await call(owner, "catalogue.get", template)).toMatchObject({
    result: { status: "Complete" },
  });
  expect(await call(owner, "catalogue.list", { library: "Completed" })).toMatchObject({
    result: [{ id, status: "Complete" }],
  });
  list = answer(Checklist, await change("example:buy", "Reset"));
  expect(list).toMatchObject({ complete: false, verified: 2, total: 3 });
  list = answer(Checklist, await change("template:cover", "Reset"));
  expect(list.verified).toBe(1);
  expect((await first(call)).verified).toBe(0);
  expect(
    JSON.stringify(await call(owner, "catalogue.list", { library: "Completed" })),
  ).not.toContain(id);
});
it("keeps skipped private items outside the denominator after the author revokes sharing", async () => {
  const { call } = await libraryFixture();
  const made = answer(
    ExampleView,
    await call("li", "example.create", {
      title: "Private review",
      category: "Routines",
      prompt: "Explain these dates.",
      requires: [],
      sample: "Monday",
      schedule: "0 9 * * 1",
      intendedAudience: "Sam",
    }),
  );
  const item = made.id;
  const granted = answer(
    ExampleView,
    await call("li", "example.share", {
      id: item,
      version: made.version,
      audience: { people: ["sam@acme.com"], groups: [], workspace: false },
    }),
  );
  const plan = answer(
    Listing,
    await call(owner, "collection.create", {
      title: "My plan",
      description: "Decide what to check",
      steps: [
        { item: "template:trading", result: "Check dashboard", optional: false },
        { item, result: "Optional reminder", optional: true },
      ],
    }),
  );
  const started = answer(Checklist, await call(owner, "collection.start", { id: plan.id }));
  const { id, version } = started;
  answer(
    Checklist,
    await call(owner, "collection.change", { id, version, step: item, action: "Skip" }),
  );
  answer(
    ExampleView,
    await call("li", "example.share", { id: item, version: granted.version, audience: onlyMe() }),
  );
  const view = answer(Checklist, await call(owner, "collection.get", { id }));
  expect(view.total).toBe(1);
  expect(view.steps[1]).toMatchObject({
    available: false,
    title: "Unavailable item",
    status: "Skipped",
  });
  expect(view.markdown).not.toContain("Private review");
  expect(
    answer(Listing, await call(owner, "catalogue.get", { id: plan.id })).checklist?.steps,
  ).toHaveLength(1);
});

it("refuses hidden apps, stale changes, empty outcomes and private-template access, including after revocation", async () => {
  const { call } = await libraryFixture();
  const step = { item: "template:cover", result: "Check the daily rate.", optional: false };
  const input = { title: "My inventory", description: "A fresh look", steps: [step] };
  const draft = answer(Listing, await call(owner, "collection.create", input));
  expect(
    await call(owner, "collection.create", { ...input, steps: [{ ...step, optional: true }] }),
  ).toMatchObject({ ok: false });
  expect(await call(owner, "collection.create", { ...input, steps: [step, step] })).toMatchObject({
    ok: false,
  });
  expect(await call("li", "collection.get", { id: draft.id })).toMatchObject({ ok: false });
  const { id, version } = answer(
    Checklist,
    await call(owner, "collection.start", { id: draft.id }),
  );
  const inputChange = { id, version, step: step.item, action: "Reuse", app: "sales" };
  expect(await call("li", "collection.change", inputChange)).toMatchObject({ ok: false });
  expect(await call(owner, "collection.change", { ...inputChange, app: "missing" })).toMatchObject({
    ok: false,
  });
  expect(await call(owner, "collection.change", inputChange)).toMatchObject({ ok: true });
  expect(await call(owner, "collection.change", inputChange)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await call("li", "app.set", { app: "sales", title: "Another title" })).toMatchObject({
    ok: true,
  });
  const latest = answer(Checklist, await call(owner, "collection.get", { id }));
  expect(latest.markdown).toContain("Another title");
  expect(await call("li", "app.set", { app: "sales", archived: true })).toMatchObject({ ok: true });
  const denied = answer(Checklist, await call(owner, "collection.get", { id }));
  expect(JSON.stringify(denied)).not.toContain("Another title");
  expect(
    await call(owner, "collection.verify", {
      id,
      version: latest.version,
      step: step.item,
      evidence: "yes",
    }),
  ).toMatchObject({ ok: false });
});
