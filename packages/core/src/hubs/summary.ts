// What the Apps page shows for each hub (concept/interface.md#apps-page): its name and look, the
// apps the person can open in it, when it last changed and by whom, and whether they may change it.
import { fileTimes, spansOf, type Spans } from "../apps/summary.ts";
import type { Context } from "../command.ts";
import { hasRole } from "../access/access.ts";
import { hubFile, visibleHubs } from "./files.ts";
import type { Hub, HubCan, HubSummary } from "./schema.ts";
import { tabsFor } from "./tabs.ts";

/** Editors save and remove hubs. */
export const hubCan = (context: Context): HubCan => ({ edit: hasRole(context.person, "editor") });

async function summaryOf(context: Context, hub: Hub, spans: Spans): Promise<HubSummary> {
  const { id, title, description, icon, color, filters = {} } = hub;
  return {
    id,
    title,
    ...(description === undefined ? {} : { description }),
    ...(icon === undefined ? {} : { icon }),
    ...(color === undefined ? {} : { color }),
    apps: (await tabsFor(context, hub)).map(({ app }) => app),
    filters: Object.keys(filters),
    ...(await fileTimes(context.repoDir, hubFile(id), spans)),
    can: hubCan(context),
  };
}

/** The hubs the person can see, each as the Apps page lists it. */
export async function listSummaries(context: Context): Promise<HubSummary[]> {
  const [hubs, spans] = await Promise.all([visibleHubs(context), spansOf(context.repoDir, "hubs")]);
  return Promise.all(hubs.map(async (hub) => summaryOf(context, hub, spans)));
}
