import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { connectorTitle } from "../loads/titles.ts";
import { readClientYaml } from "../loads/current.ts";
import { parseClientYaml } from "../sources/client-yaml.ts";
import { installedSources, type Staging } from "../sources/library.ts";
import type { FieldRef } from "./health-schema.ts";

interface Connector {
  id: string;
  title: string;
  version: unknown[];
  sources: string[];
  active: number;
  fields: FieldRef[];
}
function columns(staging: Staging | undefined, source: string): FieldRef[] {
  return Object.entries(staging?.by_source[source] ?? {}).flatMap(([table, fields]) =>
    fields.map((f) => ({ source, table, column: f.name })),
  );
}
/** No key files. Keep settings out of note and search results. Only the digest is retained. */
async function definitions(ctx: Context): Promise<Connector[]> {
  if (ctx.sources === undefined) {
    return [];
  }
  const [{ presets, staging }, text] = await Promise.all([
    installedSources(ctx.sources),
    readClientYaml(ctx),
  ]);
  const yaml = parseClientYaml(text ?? "{}");
  const result = new Map<string, Connector>();
  for (const preset of presets) {
    const tool = preset.connector ?? preset.source;
    const id = `connector:${tool}`;
    const row: Connector = result.get(id) ?? {
      id,
      title: connectorTitle(tool),
      version: [],
      sources: [],
      active: 0,
      fields: [],
    };
    const source = preset.source;
    const path = ["sources", source];
    const enabled = yaml.hasIn(path);
    const block: unknown = yaml.getIn(path);
    row.sources.push(source);
    row.version.push([preset, enabled, block, staging?.by_source[source]]);
    if (enabled) {
      row.active += 1;
      row.fields.push(...columns(staging, source));
    }
    result.set(id, row);
  }
  return [...result.values()];
}
export async function connectors(ctx: Context): Promise<Connector[]> {
  try {
    return await definitions(ctx);
  } catch (error) {
    // Without a readable contract, fail closed for these homes. Personal Context still works.
    if (
      error instanceof CommandError &&
      ["not_set_up", "upstream", "invalid_input"].includes(error.code)
    ) {
      return [];
    }
    throw error;
  }
}
