// Focused CLI help for app.edit: short overview by default, with drill-down by op, component
// type, dataset source, input type, or --schema, and recursive driver_tree nodes collapsed once.
import {
  AppOp,
  Component,
  COMPONENT_TYPES,
  CubeDataset,
  DerivedDataset,
  Input,
  MAX_TREE_DEPTH,
} from "@dipper/contracts";
import Value from "typebox/value";
import { draft2020 } from "./json-schema.ts";
import { firstSentence } from "./describe-input.ts";
import {
  COMPONENT_EXAMPLES,
  DATASET_EXAMPLES,
  INPUT_EXAMPLES,
  OP_EXAMPLES,
  type AppEditExample,
} from "./app-edit-examples.ts";

export interface AppEditHelpQuery {
  readonly op?: string | undefined;
  readonly component?: string | undefined;
  readonly dataset?: string | undefined;
  readonly input?: string | undefined;
  readonly schema?: boolean | undefined;
}

type JsonObject = Record<string, unknown>;

const DATASET_SOURCES = ["cube", "derived"] as const;
const INPUT_TYPES = ["date_range", "select", "number"] as const;

const COMPONENT_SUMMARIES: Readonly<Record<string, string>> = {
  kpi: "Single headline number with optional comparison and sparkline.",
  line: "Line chart over a dimension or time axis.",
  bar: "Bar chart comparing categories or periods.",
  stacked_bar: "Stacked bar chart showing parts of a total (set percent: true for 100% stacked).",
  area: "Area chart over a dimension or time axis.",
  stacked_area:
    "Stacked area chart showing composition over time (set percent: true for 100% stacked).",
  combo: "Combined bars and lines on shared or dual axes.",
  map: "US map. Bind geography to a text code and value to any numeric field, one row per area. Infer level from geo_states.state_code, geo_counties.county_code, geo_cities.city_code or geo.metro_code. For another field specify level: state (two letters), county (5-digit FIPS), city (7-digit place FIPS) or metro (5-digit CBSA). Optional: metrics for up to two more fields, sidebar: false to hide the ranking, population for a per-resident index. A state map can drill into counties with counties: {dataset, code}. A metro map can add states and then counties. Group each dataset independently.",
  sankey:
    "Branching paths from observed transition rows. Use bars for straight funnels. Filter the underlying cohort before counting a whole path.",
  scatter: "Scatter plot comparing two measures per entity.",
  driver_tree: `Use one total per period per node. Keep the dateRange and compare, without dimensions or granularity. KPI decomposed into driver nodes whose contributions add up to their parent (sum, signed_sum, product, quotient, formula), or related directional ones that show no amount (up to ${String(MAX_TREE_DEPTH)} levels).`,
  table: "Tabular rows with formatting, highlights, and optional totals.",
  markdown: "Formatted text and notes.",
  dynamic_summary:
    "Markdown written by the fast AI model from a prompt and the app's data, refreshed when data changes, on a schedule, or by hand.",
  custom:
    "A card drawn by React code written for this app, when no other type fits. Read build-a-custom-component with guide.get first.",
  section: "Visual section heading grouping components below it.",
};

const DATASET_SUMMARIES: Readonly<Record<string, string>> = {
  cube: "Query Cube measures, dimensions, segments, timeDimension, filters, and compare.",
  derived: "DuckDB SQL SELECT over earlier datasets in the same app.",
};

const INPUT_SUMMARIES: Readonly<Record<string, string>> = {
  date_range: "Date range picker with relative or fixed periods and optional comparison.",
  select:
    "Single or multi-select dropdown from static options or a Cube dimension. For optional segments, set multiple and segments to true, list segment names as options, and connect datasets with segmentInputs.",
  number: "Numeric parameter referenced as $name in filters or derived SQL.",
};

function isObj(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collapsedDocumentComponent(value: JsonObject, props: JsonObject): JsonObject | undefined {
  if (
    !isObj(props["type"]) ||
    props["type"]["const"] !== "component" ||
    !isObj(props["component"]) ||
    !Array.isArray(props["component"]["anyOf"])
  ) {
    return undefined;
  }
  return {
    ...value,
    properties: {
      ...props,
      component: {
        type: "object",
        description:
          "Any governed component without grid at (see component.add or --component <type>).",
      },
    },
  };
}

function isDriverNodeProps(props: JsonObject): boolean {
  return isObj(props["children"]) && isObj(props["dataset"]) && isObj(props["field"]);
}

/**
 * Collapses the 6-level unrolled driver_tree node schema so the node shape appears once, with
 * `children` documented as recursive up to 6 levels deep.
 */
function collapseDriverNodeSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(collapseDriverNodeSchema);
  }
  if (!isObj(value)) {
    return value;
  }
  const props = value["properties"];
  if (isObj(props)) {
    const collapsedDoc = collapsedDocumentComponent(value, props);
    if (collapsedDoc !== undefined) {
      return collapsedDoc;
    }
    if (isDriverNodeProps(props)) {
      const collapsedProps: JsonObject = {};
      for (const [k, v] of Object.entries(props)) {
        collapsedProps[k] =
          k === "children"
            ? {
                type: "array",
                minItems: 1,
                description: `Child nodes with the same shape as this node, up to ${String(MAX_TREE_DEPTH)} levels deep.`,
              }
            : collapseDriverNodeSchema(v);
      }
      return { ...value, properties: collapsedProps };
    }
  }
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = collapseDriverNodeSchema(v);
  }
  return out;
}

function formatExample(example: AppEditExample): string {
  const json = JSON.stringify(example).replaceAll("'", "'\\''");
  return `dipper --as <email> app.edit '${json}'`;
}

function fieldLines(schema: unknown): string[] {
  if (!isObj(schema) || !isObj(schema["properties"])) {
    return [];
  }
  const required = new Set(
    Array.isArray(schema["required"])
      ? schema["required"].filter((v): v is string => typeof v === "string")
      : [],
  );
  return Object.entries(schema["properties"]).map(([key, prop]) => {
    const req = required.has(key) ? " (required)" : "";
    const desc =
      isObj(prop) && typeof prop["description"] === "string"
        ? ` — ${firstSentence(prop["description"])}`
        : "";
    return `  ${key}${req}${desc}`;
  });
}

function opEntries(): { name: string; summary: string; schema: JsonObject }[] {
  return AppOp.anyOf.flatMap((variant) => {
    const json = collapseDriverNodeSchema(draft2020(variant));
    if (!isObj(json) || !isObj(json["properties"])) {
      return [];
    }
    const opProp = json["properties"]["op"];
    const name = isObj(opProp) && typeof opProp["const"] === "string" ? opProp["const"] : undefined;
    if (name === undefined) {
      return [];
    }
    const rawDesc = typeof json["description"] === "string" ? json["description"] : "";
    return [{ name, summary: firstSentence(rawDesc), schema: json }];
  });
}

function overviewLines(header: string): string {
  const ops = opEntries().map(({ name, summary }) => `  ${name.padEnd(24)} ${summary}`);
  const components = COMPONENT_TYPES.map(
    (type) => `  ${type.padEnd(14)} ${COMPONENT_SUMMARIES[type] ?? ""}`,
  );
  const datasets = DATASET_SOURCES.map(
    (src) => `  ${src.padEnd(10)} ${DATASET_SUMMARIES[src] ?? ""}`,
  );
  const inputs = INPUT_TYPES.map((type) => `  ${type.padEnd(12)} ${INPUT_SUMMARIES[type] ?? ""}`);
  return [
    header,
    "",
    "Drill in for fields and working examples:",
    "  dipper help app.edit --op <op>              (e.g. --op driver_tree.node.add)",
    "  dipper help app.edit --component <type>     (e.g. --component driver_tree)",
    "  dipper help app.edit --dataset <source>     (e.g. --dataset derived)",
    "  dipper help app.edit --input <type>         (e.g. --input date_range)",
    "  dipper help app.edit --schema               (full JSON Schema)",
    "",
    "Ops:",
    ...ops,
    "",
    "Component types:",
    ...components,
    "",
    "Dataset sources:",
    ...datasets,
    "",
    "Input types:",
    ...inputs,
  ].join("\n");
}

function opHelp(name: string): { text: string } | { error: string } {
  const entries = opEntries();
  const found = entries.find((entry) => entry.name === name);
  if (found === undefined) {
    return {
      error: `app.edit has no op ${name}. Ops: ${entries.map((e) => e.name).join(", ")}.`,
    };
  }
  const example = OP_EXAMPLES[name];
  return {
    text: [
      `app.edit op: ${name}`,
      ...(typeof found.schema["description"] === "string" ? ["", found.schema["description"]] : []),
      "",
      "Fields:",
      ...fieldLines(found.schema),
      ...(example === undefined ? [] : ["", "Example:", `  ${formatExample(example)}`]),
      "",
      "Schema:",
      JSON.stringify(found.schema, null, 2),
    ].join("\n"),
  };
}

function componentHelpPage(type: string): { text: string } | { error: string } {
  if (!COMPONENT_TYPES.some((t) => t === type)) {
    return {
      error: `Unknown component type ${type}. Types: ${COMPONENT_TYPES.join(", ")}.`,
    };
  }
  const variant = Component.anyOf.find((each) => Value.Check(each.properties.type, type));
  const schema = variant === undefined ? {} : collapseDriverNodeSchema(draft2020(variant));
  const example = COMPONENT_EXAMPLES[type];
  return {
    text: [
      `app.edit component: ${type}`,
      "",
      COMPONENT_SUMMARIES[type] ?? "",
      "",
      "Fields:",
      ...fieldLines(schema),
      ...(example === undefined ? [] : ["", "Example:", `  ${formatExample(example)}`]),
      "",
      "Schema:",
      JSON.stringify(schema, null, 2),
    ].join("\n"),
  };
}

function datasetHelpPage(source: string): { text: string } | { error: string } {
  if (source !== "cube" && source !== "derived") {
    return {
      error: `Unknown dataset source ${source}. Sources: ${DATASET_SOURCES.join(", ")}.`,
    };
  }
  const schema = draft2020(source === "cube" ? CubeDataset : DerivedDataset);
  const example = DATASET_EXAMPLES[source];
  return {
    text: [
      `app.edit dataset source: ${source}`,
      "",
      DATASET_SUMMARIES[source] ?? "",
      "",
      "Fields:",
      ...fieldLines(schema),
      ...(example === undefined ? [] : ["", "Example:", `  ${formatExample(example)}`]),
      "",
      "Schema:",
      JSON.stringify(schema, null, 2),
    ].join("\n"),
  };
}

function inputHelpPage(type: string): { text: string } | { error: string } {
  if (type !== "date_range" && type !== "select" && type !== "number") {
    return {
      error: `Unknown input type ${type}. Types: ${INPUT_TYPES.join(", ")}.`,
    };
  }
  const variants = Input.anyOf.filter((each) => Value.Check(each.properties.type, type));
  const schemas = variants.map((v) => draft2020(v));
  const shown = schemas.length === 1 ? schemas[0] : { anyOf: schemas };
  const example = INPUT_EXAMPLES[type];
  return {
    text: [
      `app.edit input type: ${type}`,
      "",
      INPUT_SUMMARIES[type] ?? "",
      "",
      "Fields:",
      ...fieldLines(schemas[0]),
      ...(example === undefined ? [] : ["", "Example:", `  ${formatExample(example)}`]),
      "",
      "Schema:",
      JSON.stringify(shown, null, 2),
    ].join("\n"),
  };
}

/** Renders focused help for app.edit: short overview by default, or one selector page. */
export function appEditHelp(
  header: string,
  fullSchema: unknown,
  query: AppEditHelpQuery = {},
): { text: string } | { error: string } {
  const chosen = [
    query.op !== undefined,
    query.component !== undefined,
    query.dataset !== undefined,
    query.input !== undefined,
    query.schema === true,
  ].filter(Boolean).length;
  if (chosen > 1) {
    return { error: "Use only one of --op, --component, --dataset, --input, or --schema." };
  }
  if (query.op !== undefined) {
    return opHelp(query.op);
  }
  if (query.component !== undefined) {
    return componentHelpPage(query.component);
  }
  if (query.dataset !== undefined) {
    return datasetHelpPage(query.dataset);
  }
  if (query.input !== undefined) {
    return inputHelpPage(query.input);
  }
  if (query.schema === true) {
    return {
      text: [
        header,
        "",
        "Input schema:",
        JSON.stringify(collapseDriverNodeSchema(fullSchema), null, 2),
      ].join("\n"),
    };
  }
  return { text: overviewLines(header) };
}
