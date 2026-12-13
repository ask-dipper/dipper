import Type from "typebox";
import type { AppSummary } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import { changeLibrary, records } from "../library/db.ts";
import { skillsFor } from "../skills/repo.ts";
import type { Skill } from "../skills/file.ts";
import { listSummaries } from "../apps/summary.ts";
import { withDrafts } from "../apps/drafts/draft.ts";
import { pathOf } from "../web/view.ts";
import type { Listing, LibraryFilter } from "./schema.ts";

const bookmarks = records("bookmarks", Type.Array(Type.String()));

export function saveForLater(ctx: Context, id: string, saved: boolean): void {
  const person = personOf(ctx);
  changeLibrary(ctx, (db) => {
    const ids = new Set(bookmarks.get(db, person));
    if (saved) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    bookmarks.put(db, person, [...ids]);
  });
}

export function listing(
  item: Pick<Listing, "id" | "category" | "title" | "description" | "action"> & Partial<Listing>,
): Listing {
  return {
    author: "Dipper",
    audience: "Everyone in this workspace",
    requirements: [],
    status: "Ready",
    ready: true,
    saved: false,
    library: [],
    ...item,
  };
}

function skillListing(skill: Skill): Listing {
  const own = skill.kind === "client";
  const title = skill.name.charAt(0).toUpperCase() + skill.name.slice(1).replaceAll("-", " ");
  return listing({
    id: `skill:${skill.name}`,
    category: "Skills",
    title,
    description: skill.description,
    author: own ? "Workspace" : "Dipper",
    audience: skill.groups?.join(", ") ?? skill.audience ?? "Everyone in this workspace",
    requirements:
      skill.inputs?.filter((input) => input.required).map((input) => input.prompt) ?? [],
    action: "Run skill",
    prompt: `/${skill.name}`,
    method: skill.instructions.trim(),
    library: own ? ["Workspace", "Shared with me"] : [],
  });
}

function appListing(ctx: Context, app: AppSummary): Listing {
  const mine = app.owner?.toLowerCase() === personOf(ctx);
  const library: LibraryFilter[] = mine ? ["Mine"] : ["Shared with me"];
  if (app.visibility === "workspace") {
    library.push("Workspace");
  }
  if (app.draft !== undefined) {
    library.push("In progress");
  }
  return listing({
    id: `app:${app.id}`,
    category: "Apps",
    title: app.title,
    description: app.description ?? "Open the app in Apps.",
    author: app.owner ?? "Workspace",
    audience: app.visibility === "workspace" ? "Workspace" : app.groups.join(", ") || "Restricted",
    action: "Open app",
    path: pathOf({ page: "app", app: app.id }),
    status: app.draft === undefined ? "Set up" : "Draft",
    library,
  });
}

async function liveWork(ctx: Context): Promise<Listing[]> {
  const person = personOf(ctx);
  const [apps, routines, alerts] = await Promise.all([
    listSummaries(ctx, false).then(async (summaries) => withDrafts(ctx, summaries, false)),
    ctx.routines?.list({ owner: person }) ?? [],
    ctx.alerts?.list(person) ?? [],
  ]);
  const mine = {
    author: person,
    audience: "Only you",
    library: ["Mine"] satisfies LibraryFilter[],
  };
  return [
    ...apps
      .filter((app) => app.owner?.toLowerCase() === person || app.groups.length > 0)
      .map((app) => appListing(ctx, app)),
    ...routines.map((row) =>
      listing({
        ...mine,
        id: `routine:${row.id}`,
        category: "Routines",
        title: row.name,
        description: row.prompt ?? row.skill ?? "Your routine",
        action: "Open routine",
        status: row.state,
        prompt: `Show my routine ${row.id} and its controls.`,
      }),
    ),
    ...alerts.map((row) =>
      listing({
        ...mine,
        id: `alert:${row.id}`,
        category: "Alerts",
        title: row.name,
        description: "Your alert",
        action: "Open alert",
        status: row.state,
        path: pathOf({ page: "alerts", alert: row.id }),
      }),
    ),
  ];
}

/** Fetch from the owning domain again for every detail read, save and list. A bookmark is
 * never proof of access and never holds a copy of the title or contents. */
export async function catalogue(ctx: Context): Promise<Listing[]> {
  const [skills, live] = await Promise.all([skillsFor(ctx), liveWork(ctx)]);
  const saved = new Set(bookmarks.find(ctx, personOf(ctx)));
  const items = [
    ...skills.filter((skill) => skill.name !== "shopify-sales").map(skillListing),
    ...live,
  ];
  return items.map((item) => {
    const library = [...item.library];
    const marked = saved.has(item.id);
    if (marked) {
      library.push("Saved for later");
    }
    if (library.length > 0) {
      library.unshift("All in library");
    }
    return { ...item, library, saved: marked };
  });
}

export async function detail(ctx: Context, id: string): Promise<Listing> {
  const item = (await catalogue(ctx)).find((entry) => entry.id === id);
  if (item === undefined) {
    throw new CommandError("not_found", "This Discover item is unavailable.");
  }
  return item;
}
