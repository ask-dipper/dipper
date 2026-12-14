import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readFeeds, type Feeds } from "../marts/feeds.ts";
import type { ClientBlocks } from "../sources/client-yaml.ts";
import { declaredNameOf } from "../sources/dbt-source.ts";
import { sourceLoads } from "../sources/load-owner.ts";
import type { Placement } from "../sources/placement.ts";
import type { Load } from "../loads/runner.ts";

export interface Readers {
  readonly feeds: ReadonlyMap<string, Feeds>;
  readonly loads: readonly Load[];
  readonly known: boolean;
}

export function unavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    ["EACCES", "EPERM", "ENOTDIR"].includes(String(error.code))
  );
}

export async function workspaceReaders(ctx: Context): Promise<Readers> {
  try {
    const feeds = await readFeeds(ctx.repoDir);
    // Staging-only projects don't need a network call. Raw source() names can come from a
    // connector's dataset, rather than the source name, so match those to actual owned loads.
    const raw = [...feeds.values()].some((f) => f.sources.some((s) => !s.includes(".stg_")));
    const loads = raw && ctx.loads ? await ctx.loads.list(ctx.signal) : [];
    return { feeds, loads, known: true };
  } catch (error) {
    if ((error instanceof CommandError || unavailable(error)) && ctx.signal?.aborted !== true) {
      return { feeds: new Map(), loads: [], known: false };
    }
    throw error;
  }
}

export function directReaders(
  state: Readers,
  placement: Placement | undefined,
  tables: string[],
  blocks: ClientBlocks,
): string[] {
  const raw = new Set<string>();
  if (placement) {
    raw.add(placement.connection ?? placement.preset.source);
    const { owns } = sourceLoads(placement, blocks);
    for (const load of state.loads) {
      if (load.dataset !== undefined && owns(load.name)) {
        raw.add(declaredNameOf(load.dataset));
      }
    }
  }
  return [...state.feeds]
    .filter(
      ([name, feed]) =>
        feed.models.some((m) => tables.includes(m)) ||
        feed.sources.some((s) => {
          const [source = "", table = ""] = s.split(".");
          return raw.has(source) || (name !== table && tables.includes(table));
        }),
    )
    .map(([name]) => name)
    .toSorted();
}
