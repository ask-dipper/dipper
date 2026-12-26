import Type from "typebox";
import {
  AppId,
  FilterPicker,
  acceptsSegments,
  segmentOptions,
  datasetInputs,
  isDerived,
  type App,
  type Input,
  type CubeDataset,
  type AppOp,
} from "@dipper/contracts";
import { strict } from "../strict.ts";
import { defineCommand, type Context } from "../command.ts";
import { appToRead, FromDraft, PublishedCubes } from "../apps/drafts/draft.ts";
import { contextToRead } from "./app-cube-drafts.ts";
import { canEdit } from "../apps/permissions.ts";
import { placedComponents } from "../apps/tree.ts";
import { sourceNames, protection, mappingOf } from "../apps/filter-sources.ts";
import { sectionTitles } from "../cubes/listed.ts";
import { organized, readSections } from "../cubes/organization.ts";
import { visibleMeta } from "../cube/request.ts";
import { maskedMembers } from "../cube/personal.ts";
import { titleOf, type MetaMember } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";

export const appFilters = defineCommand({
  name: "app.filters",
  description:
    "Inspect dashboard filter settings and each card’s sources. Editors also see compatible fields and segments for mapping filters in app.edit. Read draft: true when editing an existing draft.",
  input: Type.Object({ app: AppId, draft: FromDraft, publishedCubes: PublishedCubes }, strict),
  output: FilterPicker,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async (input, context) => {
    const opened = await appToRead(context, input.app, input.draft);
    const catalog = canEdit(opened, context.person)
      ? await filterCatalog(await contextToRead(context, opened, input))
      : { dimensions: [], cubes: [] };
    return { result: picker(opened, catalog) };
  },
});

export async function filterCatalog(context: Context): Promise<Catalog> {
  const [meta, saved] = await Promise.all([visibleMeta(context), readSections(context.repoDir)]);
  const { cubes, sections } = organized(meta.cubes, saved);
  const headings = sectionTitles(sections);
  const masked = maskedMembers(meta, context.person.scopes);
  return {
    dimensions: cubes.flatMap((cube) => cube.dimensions.filter((field) => !masked.has(field.name))),
    cubes: cubes.map((cube) => ({
      ...(sections.length ? { section: headings.get(cube.name) ?? "Other" } : {}),
      name: cube.name,
      title: cube.title ?? cube.name,
      segments: (cube.segments ?? []).map((s) => ({ name: s.name, title: s.title ?? s.name })),
    })),
  };
}

/** What a filter can be connected to: the fields and segments the person can see. */
export interface Catalog {
  dimensions: MetaMember[];
  cubes: FilterPicker["cubes"];
}
function compatible(dataset: CubeDataset, input: Input, member: MetaMember) {
  const type = input.type === "date_range" ? "time" : input.type === "number" ? "number" : "string";
  if ((member.type ?? "string") !== type || !acceptsSegments(dataset, member.name)) {
    return false;
  }
  return (
    type !== "time" ||
    !dataset.timeDimension?.granularity ||
    dataset.timeDimension.dimension === member.name
  );
}
function choices(dataset: CubeDataset, input: Input, catalog: Catalog) {
  const options = segmentOptions(input);
  if (options) {
    const allowed = catalog.cubes.some((cube) =>
      options.every(
        (option) =>
          acceptsSegments(dataset, option) && cube.segments.some((s) => s.name === option),
      ),
    );
    return allowed ? [{ name: "segments", title: "Match all selected segments" }] : [];
  }
  return catalog.dimensions
    .filter((member) => compatible(dataset, input, member))
    .map((member) => ({ name: member.name, title: titleOf(member) }));
}
function picker(app: App, catalog: Catalog): FilterPicker {
  const inputs = app.inputs ?? {};
  const datasets = Object.values(app.datasets ?? {});
  const cubes = catalog.cubes.filter((cube) =>
    cube.segments.some((segment) =>
      datasets.some((dataset) => acceptsSegments(dataset, segment.name)),
    ),
  );
  const targets = placedComponents(app).flatMap(({ component }) =>
    sourceNames(app, component).flatMap((source) => {
      const dataset = app.datasets?.[source];
      if (!dataset) {
        return [];
      }
      return Object.entries(inputs).flatMap(([name, input]) => {
        const connected = datasetInputs(dataset).includes(name);
        if (isDerived(dataset) && !connected) {
          return [];
        }
        const reason = protection(app, component, source, name, input);
        const fields =
          reason !== undefined || isDerived(dataset) ? [] : choices(dataset, input, catalog);
        return [
          {
            card: component.id,
            source,
            input: name,
            connected,
            field: mappingOf(dataset, name, input),
            fields,
            ...(reason !== undefined ? { reason } : {}),
          },
        ];
      });
    }),
  );
  return { inputs, cubes, targets };
}
function checkConnections(
  targets: FilterPicker["targets"],
  op: Extract<AppOp, { op: "input.configure" }>,
) {
  for (const { source, card, field } of op.connections) {
    const row = targets.find((t) => t.card === card && t.source === source && t.input === op.name);
    if (
      !row ||
      row.reason !== undefined ||
      (field !== null && !row.fields.some((f) => f.name === field))
    ) {
      throw new CommandError(
        "invalid_input",
        row?.reason ?? "Choose an available field for this source.",
      );
    }
  }
}
export function checkPicker(app: App, catalog: Catalog, op: AppOp): void {
  const { targets, cubes } = picker(app, catalog);
  if (op.op === "input.configure") {
    checkConnections(targets, op);
  }
  if (op.op === "input.add" || op.op === "input.update" || op.op === "input.configure") {
    const options = segmentOptions(op.op === "input.add" ? op.input : app.inputs?.[op.name]);
    if (
      options &&
      !cubes.some((cube) => options.every((value) => cube.segments.some((s) => s.name === value)))
    ) {
      throw new CommandError("invalid_input", "Choose available segments from one source cube.");
    }
  }
}
