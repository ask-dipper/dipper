// Cube metadata already enforces this caller's groups. A dataset naming a member is never
// authority to resolve that member, read its source or see its notes.
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMeta, type Meta } from "../cube/client.ts";
import { titleOf, wordingOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { builds } from "../guide/pages.ts";
import { connectorTitle } from "../loads/titles.ts";
import { pathOf } from "../web/view.ts";
import type { NoteObject } from "./object-schema.ts";
import { notes, pending } from "./records.ts";

interface MemberHome {
  object: NoteObject;
  version: unknown;
  dependencies: string[];
  definition: string;
}
export function dataHome(id: string): boolean {
  return id.startsWith("metric:") || id.startsWith("source:");
}
function hasDataNotes(ctx: Context): boolean {
  return (
    notes
      .list(ctx)
      .some((n) => dataHome(n.current.home) || n.history.some((h) => dataHome(h.home))) ||
    pending.list(ctx).some((s) => dataHome(s.proposed.home))
  );
}
function fromCube(ctx: Context, cube: Meta["cubes"][number]): MemberHome[] {
  const canEdit = builds(ctx.person);
  const sources = cube.meta?.sources ?? [];
  const audience = "People with access to this metric";
  return cube.measures.map((member) => {
    const { copyOf, nuance } = wordingOf(member.meta);
    const title = titleOf(member);
    const dependencies = sources.map((s) => `source:${s}`);
    if (copyOf !== undefined) {
      dependencies.push(`metric:${copyOf}`);
    }
    const meaning = member.description ?? `${title} is a measure in ${cube.title ?? cube.name}.`;
    return {
      object: {
        id: `metric:${member.name}`,
        kind: "Metric",
        title,
        canEdit,
        audience,
        path: pathOf({ page: "metrics", metric: member.name }),
      },
      dependencies,
      version: [member, cube.meta?.date, sources],
      definition: nuance === undefined ? meaning : `${meaning} ${nuance}`,
    };
  });
}
function sourceHome(source: string, connector: string | undefined): MemberHome {
  const title = connectorTitle(source);
  const object: NoteObject = {
    id: `source:${source}`,
    kind: "Source",
    title,
    canEdit: false,
    audience: "People who can query a metric from this source",
    path: pathOf({ page: "data-health" }),
  };
  return {
    object,
    version: [source, connector],
    dependencies: connector === undefined ? [] : [connector],
    definition: `${title} supplies data for the metrics listed below. Check Data health for the latest loads.`,
  };
}
export async function memberHomes(
  ctx: Context,
  requested: boolean,
  connectors: ReadonlyMap<string, string>,
): Promise<MemberHome[]> {
  if (!requested && !hasDataNotes(ctx)) {
    return [];
  }
  try {
    const meta = await loadMeta(ctx.cube, policyNamesOf(ctx.person), ctx.signal);
    const metrics = meta.cubes.flatMap((c) => fromCube(ctx, c));
    const sources = new Set(
      meta.cubes.flatMap((c) => (c.measures.length > 0 ? (c.meta?.sources ?? []) : [])),
    );
    return [...metrics, ...[...sources].map((name) => sourceHome(name, connectors.get(name)))];
  } catch (error) {
    // If Cube cannot confirm access, omit the metric and its notes. Other homes remain usable.
    if (
      error instanceof CommandError &&
      error.code === "upstream" &&
      ctx.signal?.aborted !== true
    ) {
      return [];
    }
    throw error;
  }
}
