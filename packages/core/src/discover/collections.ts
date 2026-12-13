import { randomUUID } from "node:crypto";
import type { Context } from "../command.ts";
import { personOf } from "../access/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { ownedBy, removeOwned } from "../notes/lifecycle.ts";
import { withWriteLock } from "../repo/lock.ts";
import type {
  ChangeStep,
  Choice,
  Checklist,
  CollectionTemplate,
  CreateCollection,
  ResultStep,
  Started,
  VerifyStep,
} from "./collection-schema.ts";
import {
  collectionTemplates,
  checklists,
  templatesFor,
  myCollections,
} from "./collection-store.ts";
import { checklist, progress, progressLabel } from "./collection-view.ts";
import { listing, type Listing } from "./schema.ts";
import { supplies, type Supplies } from "./supplies.ts";
const missing = () => new CommandError("not_found", "This collection is unavailable.");

function availability(view: ReturnType<typeof progress>) {
  const needs = view.steps.filter(
    (step) => step.status === "Needs data" || step.status === "Waiting on developer",
  );
  const requirements = needs.flatMap((step) => step.dependency ?? []);
  return {
    requirements,
    ready: requirements.length === 0,
    status: view.started ? progressLabel(view) : requirements.length > 0 ? "Needs data" : "Ready",
  };
}
function filters(privateItem: boolean, complete: boolean, list?: Started): Listing["library"] {
  if (list) {
    return ["Mine", complete ? "Completed" : "In progress"];
  }
  return privateItem ? ["Mine"] : [];
}
// Use the same access-checked projection and denominator as the checklist.
// Explore needs no decisions, request details, reuse targets or evidence.
function preview(view: ReturnType<typeof progress>): NonNullable<Listing["checklist"]> {
  return {
    ...(view.started ? { started: view.id } : {}),
    steps: view.steps
      .filter((step) => step.status !== "Skipped")
      .map((step) => ({
        title: step.title,
        ...(step.available ? { category: step.category } : {}),
        verified: step.status === "Verified",
      })),
  };
}
function describe(
  template: CollectionTemplate,
  supply: Supplies,
  list?: Started,
  latest?: Started,
): Listing {
  const view = progress(supply, template, list ?? latest);
  const privateItem = Boolean(list) || template.author !== "Dipper";
  return listing({
    id: list?.id ?? template.id,
    category: "Collections",
    title: template.title,
    description: template.description,
    author: list?.owner ?? template.author,
    audience: privateItem ? "Only you" : "Everyone in this workspace",
    libraryOnly: Boolean(list),
    ...availability(view),
    ...(!list ? { checklist: preview(view) } : {}),
    action: list ? "Open checklist" : "Start collection",
    library: filters(privateItem, view.complete, list),
  });
}
export function withCollections(ctx: Context, supply: Supplies): Listing[] {
  const mine = myCollections(ctx);
  const pairs = [
    ...templatesFor(ctx).map((template) => ({
      view: describe(
        template,
        supply,
        undefined,
        mine.findLast((r) => r.template.id === template.id),
      ),
      items: template.steps.map((s) => s.item),
    })),
    ...mine.map((row) => ({
      view: describe(row.template, supply, row),
      items: [
        ...row.template.steps.map((s) => s.item),
        ...row.choices.flatMap((c) => (c.app === undefined ? [] : [`app:${c.app}`])),
      ],
    })),
  ];
  const linked = supply.items.map((item) => {
    const collections = pairs
      .filter((pair) => pair.items.includes(item.id))
      .map(({ view }) => ({ id: view.id, title: view.title, started: view.libraryOnly === true }));
    return collections.length > 0 ? { ...item, collections } : item;
  });
  return [...pairs.map((p) => p.view), ...linked];
}
export async function getCollection(ctx: Context, id: string): Promise<Checklist> {
  const supply = await supplies(ctx);
  const all = myCollections(ctx);
  const list = all.find((r) => r.id === id);
  const template = list?.template ?? templatesFor(ctx).find((t) => t.id === id);
  if (!template) {
    throw missing();
  }
  return checklist(supply, template, all, list);
}
export async function createCollection(ctx: Context, input: CreateCollection): Promise<Listing> {
  const supply = await supplies(ctx);
  const used = new Set<string>();
  for (const step of input.steps) {
    const source = supply.items.find((item) => item.id === step.item);
    if (
      !source ||
      source.status === "Coming soon" ||
      source.category === "Apps" ||
      source.libraryOnly === true
    ) {
      throw invalidInput("Choose an available Discover item for each result.");
    }
    if (used.has(step.item)) {
      throw invalidInput("Use each item only once.");
    }
    used.add(step.item);
  }
  if (input.steps.every((s) => s.optional)) {
    throw invalidInput("Include at least one required result.");
  }
  const template = { ...input, id: `collection:${randomUUID()}`, author: personOf(ctx) };
  changeLibrary(ctx, (db) => {
    collectionTemplates.put(db, template.id, template);
  });
  return describe(template, supply);
}
export async function startCollection(ctx: Context, id: string): Promise<Checklist> {
  const template = templatesFor(ctx).find((t) => t.id === id);
  if (!template) {
    throw missing();
  }
  const supply = await supplies(ctx);
  if (progress(supply, template).steps.some((s) => !s.available)) {
    throw invalidInput("One of these items is no longer available.");
  }
  const list = {
    id: `started:${randomUUID()}`,
    owner: personOf(ctx),
    version: 1,
    at: ctx.now().toISOString(),
    template,
    choices: [],
  };
  changeLibrary(ctx, (db) => {
    checklists.put(db, list.id, list);
  });
  return checklist(supply, template, myCollections(ctx), list);
}

function choose(supply: Supplies, step: ResultStep, change: ChangeStep): Choice | undefined {
  const { app, action } = change;
  const { item } = step;
  if (action === "Reset") {
    return undefined;
  }
  if (action === "Skip") {
    if (!step.optional) {
      throw invalidInput("This result is required.");
    }
    return { item, action };
  }
  if (!step.available || step.status === "Waiting on developer" || step.status === "Needs data") {
    throw invalidInput("Check the item and its dependencies first.");
  }
  if (step.status === "Skipped") {
    throw invalidInput("Include this result first.");
  }
  if (action === "Reuse") {
    return reuse(supply, step, app);
  }
  if (app !== undefined) {
    throw invalidInput("Select Reuse to link an app.");
  }
  return { item, action };
}
function reuse(supply: Supplies, step: ResultStep, app?: string): Choice {
  if (
    step.category !== "App templates" ||
    app === undefined ||
    !supply.apps.some((a) => a.id === app)
  ) {
    throw invalidInput("Choose a published app you can open for an app template result.");
  }
  return { item: step.item, action: "Reuse", app };
}
function nextChoice(
  ctx: Context,
  list: Started,
  supply: Supplies,
  change: ChangeStep | VerifyStep,
): Choice | undefined {
  const step = progress(supply, list.template, list).steps.find((s) => s.item === change.step);
  if (!step) {
    throw invalidInput("Choose a result in this checklist.");
  }
  if ("action" in change) {
    return choose(supply, step, change);
  }
  const current = list.choices.find((c) => c.item === step.item);
  if (!current || step.status !== "Set up") {
    throw invalidInput("Verify an included result only after setup and a real check.");
  }
  return {
    ...current,
    check: { by: personOf(ctx), at: ctx.now().toISOString(), evidence: change.evidence.trim() },
  };
}
export async function updateChecklist(
  ctx: Context,
  change: ChangeStep | VerifyStep,
): Promise<Checklist> {
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const supply = await supplies(ctx);
      const updated = changeLibrary(ctx, (db) => {
        const row = checklists.get(db, change.id);
        if (row?.owner !== personOf(ctx)) {
          throw missing();
        }
        if (row.version !== change.version) {
          throw new CommandError("conflict", "Reopen the checklist. It has changed.");
        }
        const choices = row.choices.filter((c) => c.item !== change.step);
        const choice = nextChoice(ctx, row, supply, change);
        if (choice) {
          choices.push(choice);
        }
        const next = { ...row, choices, version: row.version + 1 };
        checklists.put(db, row.id, next);
        return next;
      });
      return checklist(supply, updated.template, myCollections(ctx), updated);
    },
    { signal: ctx.signal },
  );
}

export async function removeChecklist(
  ctx: Context,
  input: { id: string; version: number },
): Promise<{ id: string }> {
  return withWriteLock(
    ctx.repoDir,
    async () =>
      Promise.resolve(
        changeLibrary(ctx, (db) => {
          const row = checklists.get(db, input.id);
          if (row?.owner !== personOf(ctx)) {
            throw missing();
          }
          if (row.version !== input.version) {
            throw new CommandError("conflict", "The checklist changed. Open it again.");
          }
          removeOwned(db, [row.id], ownedBy(row.owner));
          checklists.remove(db, row.id);
          return { id: row.id };
        }),
      ),
    { signal: ctx.signal },
  );
}
