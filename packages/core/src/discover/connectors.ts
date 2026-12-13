import { credentialExists, credentialFiles } from "../sources/credential-files.ts";
import { credentialDirectory } from "../sources/setup.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { connectorTitle } from "../loads/titles.ts";
import { mapNames, parseClientYaml } from "../sources/client-yaml.ts";
import { enabledBy } from "../sources/history.ts";
import { CONNECTION, installedSources, type Preset, type Staging } from "../sources/library.ts";
import { placementOf } from "../sources/placement.ts";
import { subjects, usesInput, type Subject } from "../skills/delivered.ts";
import { unused, type ConnectorSource, type ConnectorView } from "./connector-schema.ts";
import { workspaceReaders, directReaders, type Readers } from "./readers.ts";
import { listing, type Listing } from "./schema.ts";

interface Workspace {
  readonly models: Subject[];
  readonly readers: Readers;
  readonly staging: Staging | undefined;
  readonly text: string | undefined;
  readonly yaml: ReturnType<typeof parseClientYaml>;
  readonly folder: string;
  readonly canInspect: boolean;
  readonly developer: boolean;
}

async function present(folder: string, file: string): Promise<ConnectorSource["key"]> {
  try {
    return (await credentialExists(folder, file)) ? "Set" : "Missing";
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      return "Unknown";
    }
    throw error;
  }
}

/** Account for keys already entered for a named connection, before source.add. Never open one. */
async function connectionNames(ws: Workspace, preset: Preset): Promise<(string | undefined)[]> {
  if (!preset.connections) {
    return [undefined];
  }
  const names = new Set(mapNames(ws.yaml.getIn(["sources", preset.source], true)));
  const [before = "", after = ""] = preset.file.split(CONNECTION);
  const files = await credentialFiles(ws.folder);
  for (const file of files) {
    if (file.startsWith(before) && file.endsWith(after)) {
      const name = file.slice(before.length, file.length - after.length);
      if (/^[a-z][a-z0-9_]*$/u.test(name)) {
        names.add(name);
      }
    }
  }
  return names.size > 0 ? [...names].toSorted() : [undefined];
}

function related(ws: Workspace, source: string, tables: string[]): ConnectorSource["uses"] {
  const uses = ws.models
    .filter((model) => usesInput(model, source, tables))
    .map(({ id, title, installed }) => ({ id, title, installed }));
  if (source === "shopify_inventory") {
    uses.push({ id: "collection:stock", title: "Stay ahead of stockouts", installed: false });
  }
  return uses;
}

function sourceTables(ws: Workspace, source: string, connection: string | undefined): string[] {
  return Object.keys(
    ws.staging?.by_source[connection ?? source] ?? ws.staging?.by_source[source] ?? {},
  );
}

async function inspect(
  ws: Workspace,
  preset: Preset,
  connection: string | undefined,
): Promise<ConnectorSource> {
  const { source, connections: named } = preset;
  const placement = named && connection === undefined ? undefined : placementOf(preset, connection);
  const active = placement !== undefined && ws.yaml.hasIn(placement.path);
  const tables = sourceTables(ws, source, connection);
  const readers = directReaders(ws.readers, placement, tables, ws.text);
  const key = placement ? await present(ws.folder, placement.file) : "Missing";
  const fastest = preset.cadences[0];
  return {
    source,
    title: connectorTitle(source),
    named,
    active,
    key,
    form: preset.form !== undefined,
    ...(connection === undefined || !ws.developer ? {} : { connection }),
    ...(fastest === undefined ? {} : { fastest }),
    tables,
    readers: ws.canInspect ? readers : readers.slice(0, 1).map(() => "Workspace model"),
    readersKnown: ws.readers.known,
    uses: related(ws, source, tables),
  };
}

function builder(ctx: Context, available: boolean): ConnectorView {
  return {
    id: "builder:pipe",
    title: "Build a connector",
    sharedKey: false,
    developer: ctx.person.role === "developer",
    available,
    active: 0,
    sources: [],
  };
}

async function tools(ctx: Context, models: Subject[]): Promise<ConnectorView[]> {
  if (!ctx.sources) {
    return [builder(ctx, false)];
  }
  const [{ presets, staging }, text, readers] = await Promise.all([
    installedSources(ctx.sources),
    readClientYaml(ctx),
    workspaceReaders(ctx),
  ]);
  const developer = ctx.person.role === "developer";
  const ws = {
    models,
    readers,
    text,
    staging,
    yaml: parseClientYaml(text ?? "{}"),
    folder: await credentialDirectory(ctx),
    developer,
    canInspect: developer || ctx.person.support,
  };
  const groups = Map.groupBy(presets, (p) => p.connector ?? p.source);
  const views = await Promise.all(
    [...groups].map(async ([name, group]) => {
      const inputs = await Promise.all(
        group.map(async (preset) =>
          (await connectionNames(ws, preset)).map(async (connection) =>
            inspect(ws, preset, connection),
          ),
        ),
      );
      const sources = await Promise.all(inputs.flat());
      return {
        id: `connector:${name}`,
        title: connectorTitle(name),
        available: true,
        sharedKey: group.every((p) => !p.connections && p.file === group[0]?.file),
        developer,
        sources,
        active: sources.filter((s) => s.active).length,
      };
    }),
  );
  return [...views, builder(ctx, true)];
}

function unavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    ["EACCES", "EPERM", "ENOTDIR"].includes(String(error.code))
  );
}

export async function connectorViews(
  ctx: Context,
  models: Subject[],
  mode: "catalogue" | "detail" = "catalogue",
): Promise<ConnectorView[]> {
  try {
    return await tools(ctx, models);
  } catch (error) {
    if (error instanceof CommandError && ctx.signal?.aborted !== true) {
      if (mode === "detail" && ctx.person.role === "developer" && error.code === "invalid_input") {
        throw error;
      }
      return [builder(ctx, false)];
    }
    if (unavailable(error)) {
      return [builder(ctx, false)];
    }
    throw error;
  }
}

const pathOf = (row: ConnectorSource): string[] => [
  "sources",
  row.source,
  ...(row.connection !== undefined ? [row.connection] : []),
];
export async function getConnector(ctx: Context, id: string): Promise<ConnectorView> {
  const views = await connectorViews(ctx, await subjects(ctx.repoDir), "detail");
  const found = views.find((x) => x.id === id);
  if (!found) {
    throw new CommandError("not_found", "This connector is unavailable.");
  }
  // Avoid attributing a whole connector to whoever configured its first named connection.
  const paths = found.sources
    .filter((s) => s.active && (!s.named || Boolean(s.connection)))
    .map(pathOf);
  const history = await enabledBy(ctx.repoDir, paths);
  for (const row of found.sources) {
    const publisher = history.get(pathOf(row).join("."));
    if (publisher) {
      row.enabled = publisher;
    }
  }
  return found;
}

function keySummary(sources: ConnectorSource[]): string {
  if (sources.some((s) => s.key === "Unknown")) {
    return "Key status unavailable";
  }
  if (sources.every((s) => s.key === "Set")) {
    return "Key set";
  }
  return sources.some((s) => s.key === "Set") ? "Some keys missing" : "No key";
}

function sourceCount(active: number, total: number): string {
  return `${String(active)} of ${String(total)} ${total === 1 ? "" : "sources "}loading`;
}

export function connectorListing({
  id,
  title,
  developer,
  available,
  active,
  sources,
}: ConnectorView): Listing {
  const base = { id, category: "Connectors", title } as const;
  if (id === "builder:pipe") {
    return listing({
      ...base,
      description: available
        ? "Connect a tool outside the standard library."
        : "Pipelines isn’t connected in this workspace.",
      action: "Build a connector",
      ready: developer && available,
      status: available ? (developer ? "Custom pipe" : "Needs a developer") : "Unavailable",
    });
  }
  const unusedCount = sources.filter(unused).length;
  const status = unusedCount ? `${String(unusedCount)} unused` : keySummary(sources);
  const loads = sourceCount(active, sources.length);
  return listing({
    ...base,
    description: unusedCount ? `${loads} · ${keySummary(sources)}` : loads,
    status,
    action: "Review sources",
    ready: active > 0 || developer,
    library: active > 0 ? ["Workspace"] : [],
  });
}
