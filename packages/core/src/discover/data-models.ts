import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { builds } from "../guide/pages.ts";
import { connectorTitle } from "../loads/titles.ts";
import { subjects, type Subject } from "../skills/delivered.ts";
import { dbtSqlOf } from "../warehouse/settings.ts";
import { readSkills, skillsFor } from "../skills/repo.ts";
import { connectorViews } from "./connectors.ts";
import type { ConnectorView } from "./connector-schema.ts";
import { describeModel } from "./model-description.ts";
import { differences, firstPublisher } from "./model-review.ts";
import type { ModelInput, ModelView } from "./model-schema.ts";
import { listing, type Listing } from "./schema.ts";

// Only the topics explicitly planned in concept/plugins.md. They have no installable content.
const planned = [
  "Web conversion",
  "Margins",
  "Marketing spend against budget",
  "Retention",
  "Returns",
  "Email and SMS",
  "Inventory",
  "Profit",
];

function plans(models: Subject[]): Listing[] {
  return planned.flatMap((title) => {
    const id = `model:${title.toLowerCase().replaceAll(" ", "-")}`;
    if (models.some((m) => m.id === id)) {
      return [];
    }
    return [
      listing({
        id,
        title,
        category: "Data models",
        description: "Planned by Dipper",
        ready: false,
        status: "Coming soon",
        action: "",
      }),
    ];
  });
}

function links(tool: ConnectorView | undefined) {
  if (tool === undefined) {
    return {};
  }
  return tool.sharedKey ? { connector: tool.id, keyGroup: tool.id } : { connector: tool.id };
}

function inputsOf(model: Subject, connectors: ConnectorView[]): ModelInput[] {
  const groups = Map.groupBy(model.inputs, (table) => {
    for (const tool of connectors) {
      const source = tool.sources.find((row) => row.tables.includes(table));
      if (source) {
        return source.source;
      }
    }
    return table.replace(/^stg_/u, "").split("__")[0] ?? table;
  });
  return [...groups].map(([source, tables]) => {
    const tool = connectors.find((c) => c.sources.some((s) => s.source === source));
    const row = tool?.sources.find((s) => s.source === source);
    const available = row !== undefined && tables.every((t) => row.tables.includes(t));
    return {
      source,
      tables,
      title: connectorTitle(source),
      ...links(tool),
      active: row?.active ?? false,
      key: row?.key ?? "Unknown",
      form: row?.form ?? false,
      available,
    };
  });
}
type State = Pick<ModelView, "inputs" | "changes" | "status" | "installed" | "reason">;
const off = "The standard setup method is switched off or replaced in this workspace.";
async function unavailable(
  ctx: Context,
  model: Subject,
  missing: boolean,
): Promise<string | undefined> {
  const { skills } = await readSkills(ctx.repoDir);
  if (
    !skills.some((s) => s.folder === model.reference.name && s.checked.skill?.kind === "built-in")
  ) {
    return off;
  }
  if (!["duckdb", "snowflake"].includes(dbtSqlOf(ctx.warehouse?.kind ?? "duckdb"))) {
    return "This warehouse does not support the standard setup.";
  }
  if (!missing && (!ctx.draftStores?.dbt || !ctx.draftStores.cube)) {
    return "This workspace cannot keep model drafts.";
  }
  return undefined;
}
async function assess(ctx: Context, model: Subject, connectors: ConnectorView[]): Promise<State> {
  const inputs = inputsOf(model, connectors);
  const changes = await differences(ctx, model);
  if (model.installed) {
    return {
      inputs,
      installed: true,
      changes: changes ?? [],
      status: (changes?.length ?? 0) > 0 ? "Update available" : "Installed",
      ...(changes
        ? {}
        : {
            reason:
              "Dipper couldn’t compare the fitted files. Ask a developer to check the model and warehouse setup.",
          }),
    };
  }
  const missing = inputs.some((s) => !s.available || !s.active || s.key !== "Set");
  const reason = await unavailable(ctx, model, missing);
  if (reason !== undefined) {
    return { inputs, changes: [], installed: false, status: "Setup unavailable", reason };
  }
  return {
    inputs,
    changes: [],
    installed: false,
    status: missing ? "Missing requirements" : "Ready for setup",
  };
}

function blocked(ctx: Context, state: State): string | undefined {
  if (state.reason !== undefined) {
    return state.reason;
  }
  if (!ctx.draftStores?.dbt || !ctx.draftStores.cube) {
    return "This workspace cannot keep model drafts. Ask an administrator to check setup.";
  }
  return state.installed ? undefined : missingSources(ctx, state.inputs);
}
function missingSources(ctx: Context, inputs: ModelInput[]): string | undefined {
  if (inputs.some((s) => !s.available)) {
    return "Setup needs a connected Pipelines library with the required source tables.";
  }
  if (inputs.some((s) => s.key !== "Set")) {
    return "Enter the missing keys in a secure form before setup.";
  }
  if (ctx.person.role !== "developer" && inputs.some((s) => !s.active)) {
    return "Ask a developer to turn on these sources first.";
  }
  return undefined;
}
async function launch(
  ctx: Context,
  model: Subject,
  state: State,
): Promise<Pick<ModelView, "skill" | "reason">> {
  if (!builds(ctx.person) || state.status === "Installed") {
    return {};
  }
  const why = blocked(ctx, state);
  if (why !== undefined) {
    return { reason: why };
  }
  const enabled = (await skillsFor(ctx)).some(
    (skill) => skill.name === model.reference.name && skill.kind === "built-in",
  );
  if (!enabled) {
    return { reason: off };
  }
  return { skill: model.reference.name };
}

export async function inspectModel(ctx: Context, id: string): Promise<ModelView> {
  const models = await subjects(ctx.repoDir);
  const model = models.find((m) => m.id === id);
  if (!model) {
    throw new CommandError("not_found", "This model has no available setup.");
  }
  const connectors = await connectorViews(ctx, models);
  const [state, details, published] = await Promise.all([
    assess(ctx, model, connectors),
    describeModel(ctx, model),
    firstPublisher(ctx, model),
  ]);
  const action = await launch(ctx, model, state);
  return {
    id,
    title: model.title,
    ...state,
    ...details,
    ...action,
    canEnterKeys: state.status !== "Setup unavailable" && ctx.person.role === "developer",
    changes: builds(ctx.person) ? state.changes : [],
    ...(published ? { published } : {}),
  };
}

export async function modelListings(
  ctx: Context,
  models: Subject[],
  connectors: ConnectorView[],
): Promise<Listing[]> {
  const available = await Promise.all(
    models.map(async (model) => {
      const { status, installed, inputs } = await assess(ctx, model, connectors);
      const requirements = inputs.map((s) => s.title);
      return listing({
        id: model.id,
        category: "Data models",
        title: model.title,
        status,
        description: `Measures and breakdowns from ${requirements.join(", ")}.`,
        requirements,
        ready: installed || status === "Ready for setup",
        action: "View definitions",
        library: installed ? ["Workspace"] : [],
      });
    }),
  );
  return [...available, ...plans(models)];
}
