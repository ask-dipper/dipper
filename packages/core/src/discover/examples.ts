import { randomUUID } from "node:crypto";
import { COMPARISONS } from "../alerts/preset.ts";
import type { Context } from "../command.ts";
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { changeLibrary, records } from "../library/db.ts";
import { parseCron } from "../schedule/cron.ts";
import { scheduleInWords } from "../schedule/words.ts";
import { audienceFor, canRead, checkAudience, libraryOf } from "./audience.ts";
import {
  SavedExample,
  type DraftExample,
  type ExampleView,
  type Condition,
} from "./example-schema.ts";
import { examplesFor } from "./example-presets.ts";
import { knownFields, type KnownFields } from "./members.ts";
import { listing, type Listing, type LibraryFilter } from "./schema.ts";
import { onlyMe, type Versioned, type Share } from "./share-schema.ts";

const examples = records("examples", SavedExample);
function available(c: Condition, fields: KnownFields) {
  return (
    fields.get(c.measure)?.kind === "Metric" &&
    (c.period === undefined || fields.get(c.period.dimension)?.time === true) &&
    (c.split === undefined || fields.get(c.split)?.kind === "Dimension")
  );
}
function ready(draft: DraftExample, fields: KnownFields) {
  return draft.category === "Alerts"
    ? available(draft.condition, fields)
    : draft.requires.every((n) => fields.has(n));
}
function readable(draft: DraftExample, fields: KnownFields) {
  if (draft.category === "Routines") {
    return { prompt: draft.prompt, requires: draft.requires };
  }
  return { condition: draft.condition, conditionInWords: conditionWords(draft.condition, fields) };
}
function info(draft: DraftExample, fields: KnownFields) {
  const { category, sample, title, schedule } = draft;
  const ok = ready(draft, fields);
  return {
    category,
    sample,
    title,
    schedule,
    scheduleInWords: scheduleInWords(schedule),
    ready: ok,
    ...(ok ? readable(draft, fields) : {}),
  };
}
function conditionWords(c: Condition, fields: KnownFields) {
  const title = fields.get(c.measure)?.title ?? c.measure;
  const period = c.period
    ? c.period.days === 1
      ? " yesterday"
      : ` over the last ${String(c.period.days)} completed days`
    : "";
  const by = c.split !== undefined ? ` by ${fields.get(c.split)?.title ?? c.split}` : "";
  return `${title}${by}${period} ${COMPARISONS[c.comparison].words} ${String(c.threshold)}.`;
}
function describe(draft: DraftExample, fields: KnownFields) {
  if (!ready(draft, fields)) {
    return {
      description: "Check the required data before using this example.",
      requirements: ["Data for the shared example"],
    };
  }
  if (draft.category === "Routines") {
    return {
      description: draft.prompt,
      requirements: draft.requires.map((n) => fields.get(n)?.title ?? n),
    };
  }
  const { measure, split, period } = draft.condition;
  const needs = [measure, split, period?.dimension].filter((n) => n !== undefined);
  return {
    description: conditionWords(draft.condition, fields),
    requirements: needs.map((n) => fields.get(n)?.title ?? n),
  };
}
function toView(ctx: Context, s: SavedExample, fields: KnownFields): ExampleView {
  const { draft, id, version, owner: author } = s;
  return {
    ...info(draft, fields),
    id,
    version,
    author,
    audience: audienceFor(ctx, s),
    ...describe(draft, fields),
    ...(author === personOf(ctx)
      ? { sharing: s.audience, intendedAudience: draft.intendedAudience }
      : {}),
  };
}

interface Entry {
  view: ExampleView;
  library: LibraryFilter[];
}
function entries(ctx: Context, fields: KnownFields): Entry[] {
  const presets = examplesFor(fields).map(({ id, description, requirements, draft, version }) => ({
    library: [],
    view: {
      ...info(draft, fields),
      id,
      description,
      requirements,
      version,
      author: "Dipper",
      audience: "Everyone in this workspace",
    },
  }));
  const saved = examples
    .list(ctx)
    .filter((s) => canRead(ctx, s))
    .map((s) => ({ view: toView(ctx, s, fields), library: libraryOf(ctx, s) }));
  return [...presets, ...saved];
}
export function exampleListings(ctx: Context, fields: KnownFields): Listing[] {
  return entries(ctx, fields).map(({ view, library }) => {
    const { id, category, title, author, description, audience, requirements, ready: ok } = view;
    return listing({
      id,
      category,
      title,
      author,
      description,
      audience,
      requirements,
      library,
      ready: ok,
      action: ok ? "Try once" : "Check requirements",
      status: ok ? "Ready" : "Needs data",
    });
  });
}
const missing = (): CommandError => new CommandError("not_found", "This example is unavailable.");
export async function getExample(ctx: Context, id: string): Promise<ExampleView> {
  const item = entries(ctx, await knownFields(ctx)).find((x) => x.view.id === id);
  if (!item) {
    throw missing();
  }
  return item.view;
}
export async function createExample(ctx: Context, draft: DraftExample): Promise<ExampleView> {
  parseCron(draft.schedule);
  const fields = await knownFields(ctx);
  if (!ready(draft, fields)) {
    throw new CommandError(
      "restricted",
      "Choose a metric and fields you can read. Use a time dimension for a period.",
    );
  }
  const row = {
    id: `example:${randomUUID()}`,
    owner: personOf(ctx),
    version: 1,
    draft,
    audience: onlyMe(),
  };
  changeLibrary(ctx, (db) => {
    examples.put(db, row.id, row);
  });
  return toView(ctx, row, fields);
}
function ensureOwner(ctx: Context, target: Versioned, row?: SavedExample) {
  if (!row || row.owner !== personOf(ctx)) {
    throw missing();
  }
  if (row.version !== target.version) {
    throw new CommandError("conflict", "Review the current example first.");
  }
  return row;
}
export async function shareExample(ctx: Context, input: Share): Promise<ExampleView> {
  const fields = await knownFields(ctx);
  const audience = await checkAudience(ctx, input.audience, true);
  const row = changeLibrary(ctx, (db) => {
    const old = ensureOwner(ctx, input, examples.get(db, input.id));
    const next = { ...old, version: old.version + 1, audience };
    examples.put(db, input.id, next);
    return next;
  });
  return toView(ctx, row, fields);
}
export function removeExample(ctx: Context, input: Versioned): { id: string } {
  return changeLibrary(ctx, (db) => {
    const { id } = ensureOwner(ctx, input, examples.get(db, input.id));
    examples.remove(db, id);
    return { id };
  });
}
