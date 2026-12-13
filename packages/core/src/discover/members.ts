import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMeta } from "../cube/client.ts";
import { titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import type { Field } from "./member-browser.ts";
export type KnownFields = ReadonlyMap<string, Field>;
/** A missing or inaccessible dependency is never ready. Inspect metadata, never rows. */
export async function knownFields(ctx: Context): Promise<KnownFields> {
  const fields = new Map<string, Field>();
  try {
    const { cubes } = await loadMeta(ctx.cube, policyNamesOf(ctx.person), ctx.signal);
    for (const cube of cubes) {
      for (const [kind, items] of [
        ["Metric", cube.measures],
        ["Dimension", cube.dimensions],
        ["Segment", cube.segments ?? []],
      ] as const) {
        for (const item of items) {
          fields.set(item.name, {
            kind,
            name: item.name,
            title: titleOf(item),
            ...timeDimension(kind, item.type),
          });
        }
      }
    }
  } catch (error) {
    if (
      !(error instanceof CommandError && error.code === "upstream") ||
      ctx.signal?.aborted === true
    ) {
      throw error;
    }
  }
  return fields;
}

function timeDimension(kind: string, type: string | undefined): Pick<Field, "time"> {
  return kind === "Dimension" && type === "time" ? { time: true } : {};
}
export function checkFields(fields: KnownFields, names: readonly string[]): void {
  if (!names.every((name) => fields.has(name))) {
    throw new CommandError(
      "restricted",
      "Required data is missing or outside your access. Ask a developer to check the data and your access.",
    );
  }
}
