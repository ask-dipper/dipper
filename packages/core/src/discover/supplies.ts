import { modelListings } from "./data-models.ts";
import { subjects } from "../skills/delivered.ts";
import { connectorViews, connectorListing } from "./connectors.ts";
import { gallery } from "./question-gallery.ts";
import { knownFields } from "./members.ts";
import { myCollections } from "./collection-store.ts";
import { templateListings } from "./templates.ts";
import type { AppSummary } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { skillListings } from "./skill-listings.ts";
import { listSummaries } from "../apps/summary.ts";
import { withDrafts } from "../apps/drafts/draft.ts";
import { pathOf } from "../web/view.ts";
import { listing, type Listing, type LibraryFilter } from "./schema.ts";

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

async function liveWork(ctx: Context): Promise<{ items: Listing[]; apps: AppSummary[] }> {
  const person = personOf(ctx);
  const [apps, routines, alerts] = await Promise.all([
    listSummaries(ctx, false).then(async (summaries) => withDrafts(ctx, summaries, false)),
    ctx.routines?.list({ owner: person }) ?? [],
    ctx.alerts?.list(person) ?? [],
  ]);
  const reused = new Set(
    myCollections(ctx).flatMap((row) => row.choices.flatMap((c) => c.app ?? [])),
  );
  const mine = {
    author: person,
    audience: "Only you",
    library: ["Mine"] satisfies LibraryFilter[],
    libraryOnly: true,
  };
  const items = [
    ...apps
      .filter(
        (app) =>
          app.visibility === "workspace" ||
          app.owner?.toLowerCase() === person ||
          app.groups.length > 0 ||
          reused.has(app.id),
      )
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
  return { items, apps };
}

import type { RequestView } from "./request-schema.ts";
import { myRequests } from "./requests.ts";
import { exampleListings } from "./examples.ts";
export interface Supplies {
  readonly items: Listing[];
  readonly apps: AppSummary[];
  readonly requests: RequestView[];
}
async function dataItems(ctx: Context): Promise<Listing[]> {
  const models = await subjects(ctx.repoDir);
  const connectors = await connectorViews(ctx, models);
  return [...connectors.map(connectorListing), ...(await modelListings(ctx, models, connectors))];
}

export async function supplies(ctx: Context): Promise<Supplies> {
  const [skills, live, requests, fields, data] = await Promise.all([
    skillListings(ctx),
    liveWork(ctx),
    myRequests(ctx),
    knownFields(ctx),
    dataItems(ctx),
  ]);
  const items = [
    ...templateListings(ctx),
    ...gallery(ctx, fields),
    ...exampleListings(ctx, fields),
    ...skills,
    ...data,
    ...live.items,
  ];
  return { items, apps: live.apps.filter((a) => a.draft?.published !== false), requests };
}
