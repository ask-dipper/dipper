// A metric's earlier versions, for version.list and version.restore (concept/metrics.md#adding-a-metric):
// each published version of one metric, and putting one back in the metric's draft, which is then
// previewed and published like any other. History says nothing of a metric the person can't see, or of what
// another member of its cube did in the same commit.
import Type from "typebox";
import type { VersionKind } from "../drafts/version-kind.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import type { Meta } from "../cube/client.ts";
import { seesDraft } from "../drafts/authored.ts";
import { Version } from "../drafts/schemas.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import type { MetricDraft } from "../metrics/draft.ts";
import { metricVersions, type MetricVersion } from "../metrics/history.ts";
import { readSql, type Plan } from "../metrics/plan.ts";
import { plannedOf } from "../metrics/publish.ts";
import { restoredDraft } from "../metrics/restore.ts";
import { METRIC_DRAFTS } from "../metrics/stored.ts";
import { compileDraftAhead } from "../model/cube-draft.ts";
import { readModel, type Located, type ModelMember } from "../model/model.ts";
import { MEMBER_NAME } from "../model/names.ts";
import { MEMBERS } from "./model-batch.ts";
import { offersDeveloperTools } from "../surface.ts";
import { Planned } from "./model-drafts.ts";
import { draftsMetrics, FOR_AUTHORS } from "./roles.ts";

/** A metric the person can see, where the model defines it, and all they can see beside it. */
interface Opened {
  readonly home: Located;
  readonly member: ModelMember;
  readonly meta: Meta;
}

/** Throws the same for a metric that isn't there and one the person's groups can't see. */
async function openMetric(context: Context, metric: string): Promise<Opened> {
  const meta = await visibleMeta(context);
  if (!meta.cubes.some((cube) => cube.measures.some(({ name }) => name === metric))) {
    throw new CommandError("not_found", `There is no metric ${metric}.`);
  }
  const [cubeName, short] = metric.split(".");
  const home = (await readModel(context.repoDir)).find(({ cube }) => cube.name === cubeName);
  const member = home?.cube.measures?.find(({ name }) => name === short);
  if (home === undefined || member === undefined) {
    throw new CommandError(
      "invalid_input",
      `${metric} is taken from a metric defined elsewhere in the model, so its history is with that metric.`,
    );
  }
  return { home, member, meta };
}

const versionsOf = async (
  { repoDir }: Context,
  { home, member }: Opened,
): Promise<MetricVersion[]> =>
  metricVersions(repoDir, { file: home.file, cube: home.cube.name, member });

/** The version the commit names, from the same list History shows. */
function versionAt(versions: readonly MetricVersion[], metric: string, commit: string) {
  const [version, ...others] = versions.filter((each) => each.commit.startsWith(commit));
  if (version === undefined || others.length > 0) {
    throw new CommandError("not_found", `The metric ${metric} has no version at ${commit}.`);
  }
  return version;
}

const UNSEEN =
  "That version uses something in the model that is gone or that your groups can't see, so you can't restore it. Ask a developer.";

/**
 * Refuses an old version that names a member the person can't see, without saying which. A developer
 * reads the model's files, so they are told what no longer fits.
 */
async function mustSeeAll(context: Context, draft: MetricDraft, meta: Meta): Promise<void> {
  if (mayRun(context.person, FOR_AUTHORS)) {
    return;
  }
  const visible = new Set(
    meta.cubes.flatMap(({ measures, dimensions }) =>
      [...measures, ...dimensions].map(({ name }) => name),
    ),
  );
  const named = await membersNamed(context, draft);
  if (named?.every((name) => visible.has(name)) !== true) {
    throw new CommandError("forbidden", UNSEEN);
  }
}

/** The members the draft names, by full name, or undefined when its SQL can't be read. */
async function membersNamed(context: Context, draft: MetricDraft): Promise<string[] | undefined> {
  try {
    const { refs } = await readSql(draft, context.cube.warehouse);
    const own = refs.map((ref) => (ref.includes(".") ? ref : `${draft.cube}.${ref}`));
    return draft.copy_of === undefined ? own : [...own, draft.copy_of];
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** Plans the old version against the model now. Throws, saying it is the version that doesn't fit. */
async function planOld(context: Context, draft: MetricDraft, commit: string): Promise<Plan> {
  try {
    return await MEMBERS.metric.publishing.plan(context, draft);
  } catch (error) {
    if (error instanceof CommandError) {
      // conflict means an open draft here, which the page asks about.
      const code = error.code === "conflict" ? "invalid_input" : error.code;
      throw new CommandError(
        code,
        `The version at ${commit.slice(0, 7)} no longer fits the model, so nothing was restored. ${error.message}`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** Refuses to put a version over an open draft nobody agreed to discard. */
async function mustReplace(context: Context, metric: string, replace: boolean): Promise<void> {
  const draft = (await METRIC_DRAFTS.store(context)?.get(metric))?.draft;
  if (draft === undefined) {
    return;
  }
  if (!seesDraft(context, draft)) {
    throw new CommandError(
      "forbidden",
      `Someone else is drafting ${metric}, so a version can't be restored until a developer publishes or discards that draft.`,
    );
  }
  if (!replace) {
    throw openDraft(metric);
  }
}

const openDraft = (metric: string): CommandError =>
  new CommandError(
    "conflict",
    `${metric} already has a draft. Restore with replace: true to discard it.`,
  );

export const metricVersionKind: VersionKind = {
  noun: "metric",
  name: Type.String({ pattern: MEMBER_NAME }),
  output: Type.Object({
    ...Planned,
    definition: Type.String({ description: "The measure as the cube file will hold it, in YAML." }),
    notes: Type.Array(Type.String(), {
      description:
        "What the draft holds that the version didn't, such as today's description where it had none. Tell the person.",
    }),
    version: Version,
  }),
  list: async (context, metric) => {
    const versions = await versionsOf(context, await openMetric(context, metric));
    return versions.map(({ commit, at, by, message }) => ({ commit, at, by, message }));
  },
  restore: async (context, { name: metric, commit: requested, replace, version }) => {
    if (!draftsMetrics(context.person) || !offersDeveloperTools(context.surface)) {
      throw new CommandError(
        "forbidden",
        "Restoring a metric needs the developer role, or the warehouse scope, and over MCP the developer profile.",
      );
    }
    const opened = await openMetric(context, metric);
    const { home, member, meta } = opened;
    const old = versionAt(await versionsOf(context, opened), metric, requested);
    await mustReplace(context, metric, replace);
    const { definition, notes } = restoredDraft(
      { cube: home.cube.name, member },
      old.metric.member,
    );
    await mustSeeAll(context, definition, meta);
    const plan = await planOld(context, definition, old.commit);
    if (plan.text === home.text) {
      throw new CommandError(
        "invalid_input",
        `${metric} is already as it was in that version, so there is nothing to restore.`,
      );
    }
    const saved = await saveDraft(METRIC_DRAFTS, context, {
      definition,
      expected: version,
      checkCurrent: (current) => {
        if (current !== undefined && !replace) {
          throw openDraft(metric);
        }
      },
    });
    compileDraftAhead(context, [plan]);
    return { ...plannedOf(plan), definition: plan.definition, notes, version: saved };
  },
};
