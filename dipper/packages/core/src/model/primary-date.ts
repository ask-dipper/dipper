// A cube's date is declared by short name. Its file also uses short names, while
// Cube's /meta returns qualified names, limited to what the caller may query.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Meta } from "../cube/client.ts";
import type { MetaMember } from "../cube/wording.ts";
import type { ModelCube, ModelMember } from "./model.ts";

const Dated = Type.Object({ date: Type.String() });

/** Edits and warnings also need to know when the named dimension is missing or no longer a time. */
export function declaredDate({ meta }: ModelCube): string | undefined {
  return Value.Check(Dated, meta) ? meta.date : undefined;
}

function hasTime(dimensions: readonly Pick<ModelMember, "name" | "type">[], name: string): boolean {
  return dimensions.some((d) => d.name === name && d.type === "time");
}

/** The time dimension a draft can use for a preview, as a query names it. */
export function modelDate(cube: ModelCube): string | undefined {
  const name = declaredDate(cube);
  return name !== undefined && hasTime(cube.dimensions ?? [], name)
    ? `${cube.name}.${name}`
    : undefined;
}

/** A catalog can only offer a date among the dimensions available for this cube or measure. */
export function visibleDate(
  cube: Meta["cubes"][number],
  dimensions: readonly MetaMember[] = cube.dimensions,
): string | undefined {
  if (cube.meta?.date === undefined) {
    return undefined;
  }
  const name = `${cube.name}.${cube.meta.date}`;
  return hasTime(dimensions, name) ? name : undefined;
}
