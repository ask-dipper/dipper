import { randomUUID } from "node:crypto";
import { stringify } from "yaml";
import { hasRole } from "../access/access.ts";
import { checkApp } from "../apps/check.ts";
import { createAppDraft } from "../apps/drafts/draft.ts";
import { openApp } from "../apps/files.ts";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { changeLibrary, records } from "../library/db.ts";
import { listing, type Listing } from "./schema.ts";
import {
  Template,
  type CreateTemplate,
  type ShareTemplate,
  type TemplateView,
  type TemplateDays,
} from "./template-schema.ts";
import { dashboard, dashboards, skeleton } from "./template-layout.ts";

const templates = records("templates", Template);

function shown(ctx: Context, row: Template): boolean {
  return row.shared || row.author === personOf(ctx);
}
export function preview(ctx: Context, id: string): TemplateView {
  const row = dashboards.find((t) => t.id === id) ?? templates.find(ctx, id);
  if (!row || !shown(ctx, row)) {
    throw new CommandError("not_found", "This app template is unavailable.");
  }
  const canUse = hasRole(ctx.person, "editor");
  return { ...row, canUse, canShare: canUse && row.author === personOf(ctx) };
}

function item(ctx: Context, t: Template): Listing {
  const mine = t.author === personOf(ctx);
  const ready = hasRole(ctx.person, "editor");
  return listing({
    id: t.id,
    title: t.title,
    description: t.description,
    author: t.author,
    requirements: t.requirements,
    category: "App templates",
    audience: t.shared ? "Workspace" : "Only you",
    action: "Use template",
    ready,
    status: ready ? "Preview app" : "Preview only",
    library: mine ? ["Mine"] : t.author === "Dipper" ? [] : ["Shared with me", "Workspace"],
  });
}
export function templateListings(ctx: Context): Listing[] {
  return [...dashboards, ...templates.list(ctx)]
    .filter((row) => shown(ctx, row))
    .map((row) => item(ctx, row));
}

export async function newTemplate(ctx: Context, input: CreateTemplate): Promise<Listing> {
  if (input.from !== undefined && input.metrics !== undefined) {
    throw invalidInput("Choose a layout from an app or give up to three metric labels.");
  }
  const layout =
    input.from === undefined
      ? dashboard(input.metrics ?? ["Sales", "Orders", "Customers"])
      : skeleton(await openApp(ctx, input.from));
  const row: Template = {
    id: `template:${randomUUID()}`,
    author: personOf(ctx),
    shared: false,
    title: input.title,
    version: 1,
    layout,
    description:
      input.description ?? "A reusable dashboard layout. Connect the metrics in your own draft.",
    requirements: input.metrics ?? [],
  };
  changeLibrary(ctx, (db) => {
    templates.put(db, row.id, row);
  });
  return item(ctx, row);
}

export function shareTemplate(ctx: Context, input: ShareTemplate): Listing {
  return changeLibrary(ctx, (db) => {
    const row = templates.get(db, input.id);
    if (row?.author !== personOf(ctx)) {
      throw new CommandError("not_found", "This app template is unavailable.");
    }
    if (row.version !== input.version) {
      throw new CommandError("conflict", "The template changed. Review it again.");
    }
    const next = { ...row, version: row.version + 1, shared: input.shared };
    templates.put(db, next.id, next);
    return item(ctx, next);
  });
}

export async function useDashboard(
  ctx: Context,
  template: string,
  days: TemplateDays,
): Promise<string> {
  const id = `dashboard-${randomUUID()}`;
  await createAppDraft(ctx, id, async () => {
    const { title, layout } = preview(ctx, template);
    const inputs = {
      range: {
        type: "date_range",
        label: "Period",
        default: { operator: "in_last", count: days, unit: "day", completed: true },
      },
    };
    const checked = checkApp(
      { id, title, owner: ctx.person.email, sketch: true, inputs, layout },
      ctx.weekStart,
    );
    if (!checked.ok) {
      throw invalidInput(checked.problems.join(" "));
    }
    return Promise.resolve(stringify(checked.app, { lineWidth: 100 }));
  });
  return id;
}
