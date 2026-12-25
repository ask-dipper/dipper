// How a metric is worked out, which the Data page shows beside what it means
// (concept/interface.md#data-page). Cube's /meta gives only the aggregation, so the rest comes
// from the model's YAML files.
import Type from "typebox";
import { Value } from "typebox/value";
import type { ModelCube, ModelMember } from "../model/model.ts";
import type { Calculation } from "../model/metric-result.ts";

/** A rolling window as the model writes it, such as { trailing: 7 day, offset: start }. */
const Window = Type.Object({
  trailing: Type.Optional(Type.String()),
  leading: Type.Optional(Type.String()),
  offset: Type.Optional(Type.String()),
});

/** Such as "trailing 7 day", or nothing for a window Dipper can't read. */
function windowText(window: unknown): string | undefined {
  if (!Value.Check(Window, window)) {
    return undefined;
  }
  const { trailing, leading, offset } = window;
  const parts = [
    trailing === undefined ? undefined : `trailing ${trailing}`,
    leading === undefined ? undefined : `leading ${leading}`,
    offset === undefined ? undefined : `offset ${offset}`,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(", ");
}

function calculationOf(member: ModelMember): Calculation | undefined {
  const { type, sql, filters, rolling_window: rolling } = member;
  if (type === undefined) {
    return undefined;
  }
  const window = windowText(rolling);
  return {
    aggregation: type,
    ...(sql === undefined ? {} : { sql: sql.trim() }),
    ...(filters === undefined || filters.length === 0
      ? {}
      : { filters: filters.map((filter) => filter.sql.trim()) }),
    ...(window === undefined ? {} : { rollingWindow: window }),
  };
}

/** How each measure in the model's files is worked out, by its name in queries, such as orders.count. */
export function calculationsOf(model: readonly ModelCube[]): ReadonlyMap<string, Calculation> {
  return new Map(
    model.flatMap((cube) =>
      (cube.measures ?? []).flatMap((member): [string, Calculation][] => {
        const calculation = calculationOf(member);
        return calculation === undefined ? [] : [[`${cube.name}.${member.name}`, calculation]];
      }),
    ),
  );
}
