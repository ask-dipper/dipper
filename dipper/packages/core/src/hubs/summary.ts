// What the Apps page shows for each hub (concept/interface.md#apps-page): its name and look, the
// apps the person can open in it, when it last changed and by whom, and whether they may change it.
import { fileTimes } from "../apps/summary.ts";
import { keptSpans, type Spans } from "../repo/spans.ts";
import type { Context } from "../command.ts";
import { hasRole } from "../access/access.ts";
import { hubFile, visibleHubs, type VisibleHub } from "./files.ts";
import type { HubCan, HubSummary } from "./schema.ts";

/** Editors save and remove hubs. */
export const hubCan = (context: Context): HubCan => ({ edit: hasRole(context.person, "editor") });

async function summaryOf(
  context: Context,
  { hub, apps }: VisibleHub,
  spans: Spans,
): Promise<HubSummary> {
  const { id, title, description, icon, color, filters = {} } = hub;
  return {
    id,
    title,
    ...(description === undefined ? {} : { description }),
    ...(icon === undefined ? {} : { icon }),
    ...(color === undefined ? {} : { color }),
    apps,
    filters: Object.keys(filters),
    ...(await fileTimes(context.repoDir, hubFile(id), spans)),
    can: hubCan(context),
  };
}

/** The hubs the person can see, each as the Apps page lists it. */
export async function listSummaries(
  context: Context,
  only?: ReadonlySet<string>,
): Promise<HubSummary[]> {
  const [hubs, spans] = await Promise.all([
    visibleHubs(context, only),
    keptSpans(context.repoDir, "hubs"),
  ]);
  return Promise.all(hubs.map(async (hub) => summaryOf(context, hub, spans)));
}
