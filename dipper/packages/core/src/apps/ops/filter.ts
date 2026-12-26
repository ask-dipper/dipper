import { isDeepStrictEqual } from "node:util";
import type { Document } from "yaml";
import {
  type App,
  type AppOp,
  type CubeDataset,
  type Dataset,
  type DerivedDataset,
  type Input,
  NAME_LENGTH,
  isDerived,
  isPython,
  segmentOptions,
  upstreamsOf,
  upstreamTables,
  acceptsSegments,
  Member,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { cardReads, protection, sourceNames, mappingOf } from "../filter-sources.ts";
import { placedComponents, docPath } from "../tree.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";

type Configure = Extract<AppOp, { op: "input.configure" }>;
type Connection = Configure["connections"][number];
function refuse(message: string): never {
  throw new CommandError("invalid_input", message);
}

function dates(dataset: CubeDataset, ref: string, field: string | null): CubeDataset {
  const { timeDimension: time, ...rest } = dataset;
  if (field === null) {
    if (!time) {
      return rest;
    }
    const { dateRange: _range, ...bucket } = time;
    return { ...rest, timeDimension: bucket };
  }
  if (time?.granularity && time.dimension !== field) {
    refuse("Changing this field would regroup the chart.");
  }
  return { ...rest, timeDimension: { ...time, dimension: field, dateRange: ref } };
}
function segments(
  dataset: CubeDataset,
  ref: string,
  member: string,
  field: string | null,
): CubeDataset {
  if (field !== null && (field !== "segments" || !acceptsSegments(dataset, member))) {
    refuse("Only the source cube can use these segments.");
  }
  const { segmentInputs, ...rest } = dataset;
  const refs = (segmentInputs ?? []).filter((v) => v !== ref);
  if (field) {
    refs.push(ref);
  }
  return refs.length ? { ...rest, segmentInputs: refs } : rest;
}
function connect(
  dataset: CubeDataset,
  name: string,
  input: Input,
  field: string | null,
): CubeDataset {
  const ref = `$${name}`;
  if (mappingOf(dataset, name, input) === field) {
    return dataset;
  }
  const segment = segmentOptions(input)?.[0];
  if (segment !== undefined) {
    return segments(dataset, ref, segment, field);
  }
  if (field !== null && !Value.Check(Member, field)) {
    refuse("Choose a Cube field.");
  }
  if (input.type === "date_range") {
    return dates(dataset, ref, field);
  }
  return memberFilter(dataset, ref, field);
}
function memberFilter(dataset: CubeDataset, ref: string, field: string | null): CubeDataset {
  const { filters = [], ...rest } = dataset;
  const kept = filters.filter((f) => !("member" in f && f.values?.includes(ref) === true));
  const prior = filters.find((f) => "member" in f && f.values?.includes(ref) === true);
  if (field !== null) {
    kept.push({
      member: field,
      operator: prior && "member" in prior ? prior.operator : "equals",
      values: [ref],
    });
  }
  return kept.length ? { ...rest, filters: kept } : rest;
}

/** The dataset reading what `replace` gives for each dataset above, or itself when nothing moved. */
function redirect(
  app: App,
  name: string,
  dataset: DerivedDataset,
  replace: (name: string) => string,
): Dataset {
  const moved = upstreamTables(app.datasets ?? {}, name)
    .map(({ alias, source }) => ({ alias, before: source, after: replace(source) }))
    .filter(({ before, after }) => before !== after);
  if (moved.length === 0) {
    return dataset;
  }
  const now = Object.fromEntries(moved.map(({ alias, after }) => [alias, after]));
  if (isPython(dataset)) {
    return { ...dataset, tables: { ...dataset.tables, ...now } };
  }
  if (dataset.source === "warehouse") {
    return dataset;
  }
  const { sources: previous, ...rest } = dataset;
  const sources = Object.entries({ ...previous, ...now }).filter(([alias, to]) => alias !== to);
  return sources.length > 0 ? { ...rest, sources: Object.fromEntries(sources) } : rest;
}
/** The datasets a derived dataset names itself, rather than through its SQL. */
const namedSources = (dataset: DerivedDataset): string[] =>
  Object.values(isPython(dataset) ? dataset.tables : "sources" in dataset ? dataset.sources : {});
// Only the top-level conjunction is unordered. Keep nested predicates intact.
function comparable(dataset: Dataset) {
  if (isDerived(dataset) || !dataset.filters) {
    return dataset;
  }
  return { ...dataset, filters: dataset.filters.map((filter) => JSON.stringify(filter)).sort() };
}
function savePath(
  paths: Paths,

  name: string,
  next: Dataset,
  shared: boolean,
) {
  const { doc, all, pending } = paths;
  const expected = comparable(next);
  const equal = Object.entries(all).find(
    ([candidate, dataset]) =>
      !pending.has(candidate) && isDeepStrictEqual(comparable(dataset), expected),
  );
  if (equal) {
    return equal[0];
  }
  const order = Object.keys(all);
  const forward =
    isDerived(next) && namedSources(next).some((s) => order.indexOf(s) >= order.indexOf(name));
  const key = shared || forward ? variantName(all, name) : name;
  all[key] = next;
  pending.delete(key);
  doc.setIn(["datasets", key], doc.createNode(next, WRITTEN_OUT));
  return key;
}
function variantName(datasets: Record<string, Dataset>, name: string): string {
  for (let i = 2; ; i++) {
    const suffix = `_${String(i)}`;
    const key = name.slice(0, NAME_LENGTH - suffix.length) + suffix;
    if (!Object.hasOwn(datasets, key)) {
      return key;
    }
  }
}
function changeSource(
  source: string,
  dataset: CubeDataset,
  changes: Connection[],
  name: string,
  input: Input,
) {
  const change = changes.find((c) => c.source === source);
  return change ? connect(dataset, name, input, change.field) : dataset;
}

interface Paths {
  doc: Document;
  all: Record<string, Dataset>;
  pending: Set<string>;
}
/** A path's old contents are not a reusable result while any of its inputs can still
 * change in this edit. Derived datasets only reference earlier entries, so one pass
 * in declaration order covers their transitive dependencies. */
function pathsFor(doc: Document, app: App, op: Configure): Paths {
  const all = { ...app.datasets };
  const pending = new Set(op.connections.map((change) => change.source));
  for (const name of Object.keys(all)) {
    if (upstreamsOf(all, name).some((parent) => pending.has(parent))) {
      pending.add(name);
    }
  }
  return { doc, all, pending };
}
/** Rebuild a changed path from the leaves up. SQL aliases still name the original tables. */
function replaceFor(
  paths: Paths,
  app: App,
  op: Configure,
  input: Input,
  changes: Connection[],

  shared: Set<string>,
) {
  const memo = new Map<string, string>();
  function replace(name: string): string {
    const cached = memo.get(name);
    if (cached !== undefined) {
      return cached;
    }
    const before = app.datasets?.[name];
    if (!before) {
      return name;
    }
    const next = isDerived(before)
      ? redirect(app, name, before, replace)
      : changeSource(name, before, changes, op.name, input);
    if (before === next) {
      return name;
    }
    const key = savePath(paths, name, next, shared.has(name));
    memo.set(name, key);
    return key;
  }
  return replace;
}
function configuredInput(app: App, op: Configure) {
  if (
    Object.keys(op.set ?? {}).some(
      (key) => !["label", "multiple", "default", "rule", "required", "locked"].includes(key),
    )
  ) {
    refuse("Only change filter settings with input.configure.");
  }
  const input = app.inputs?.[op.name];
  if (!input) {
    refuse(`No filter named ${op.name}.`);
  }
  return input;
}
function convertDefault(doc: Document, op: Configure, input: Input) {
  const set = op.set;
  if (
    !set ||
    !Object.hasOwn(set, "multiple") ||
    Object.hasOwn(set, "default") ||
    input.type !== "select"
  ) {
    return;
  }
  const path = ["inputs", op.name, "default"];
  if (set["multiple"] === true && typeof input.default === "string") {
    doc.setIn(path, doc.createNode([input.default]));
  } else if (set["multiple"] !== true && Array.isArray(input.default)) {
    if (input.default.length !== 1) {
      refuse("Choose a single default before turning off multiple selection.");
    }
    doc.setIn(path, input.default[0]);
  }
}
export function configure(doc: Document, app: App, op: Configure): void {
  const input = configuredInput(app, op);
  convertDefault(doc, op, input);
  const cards = placedComponents(app).map((item) => ({
    ...item,
    names: sourceNames(app, item.component),
  }));
  const paths = pathsFor(doc, app, op);
  for (const id of [...new Set(op.connections.map((c) => c.card))].sort()) {
    const card = cards.find((item) => item.component.id === id);
    if (!card) {
      refuse(`Unknown card ${id}.`);
    }
    const changes = op.connections.filter((c) => c.card === id);
    for (const { source } of changes) {
      if (!card.names.includes(source)) {
        refuse(`Card ${id} does not read ${source}.`);
      }
      const reason = protection(app, card.component, source, op.name, input);
      if (reason !== undefined) {
        refuse(reason);
      }
    }
    const shared = new Set(cards.filter((item) => item !== card).flatMap((item) => item.names));
    const replace = replaceFor(paths, app, op, input, changes, shared);
    for (const { name, path } of cardReads(card.component)) {
      const key = replace(name);
      if (key !== name) {
        doc.setIn([...docPath(card.at), ...path], key);
      }
    }
  }
}
