// Snowflake does not guarantee a subquery's row order. Reapply the requested
// order to the projected columns when numbering the rows for Cube. A window's
// ORDER BY 1 means a constant, so convert ordinals to actual result names.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { quotedName } from "./sql-text.ts";

export const Identifier = Type.Object({
  value: Type.String(),
  quote_style: Type.Optional(Type.Literal('"')),
});
const Column = Type.Object({ Identifier });
const Qualified = Type.Object({ CompoundIdentifier: Type.Array(Identifier) });
const QualifiedStar = Type.Object({
  QualifiedWildcard: Type.Tuple([Type.Object({ ObjectName: Type.Array(Column) }), Type.Unknown()]),
});
const Ordinal = Type.Object({
  Value: Type.Object({
    value: Type.Object({ Number: Type.Tuple([Type.String(), Type.Boolean()]) }),
  }),
});
const Alias = Type.Object({
  ExprWithAlias: Type.Object({ alias: Identifier, expr: Type.Unknown() }),
});
const Unnamed = Type.Object({ UnnamedExpr: Type.Unknown() });
const Select = Type.Object({ Select: Type.Object({ projection: Type.Array(Type.Unknown()) }) });
const SetOperation = Type.Object({ SetOperation: Type.Object({ left: Type.Unknown() }) });
const Expression = Type.Object({
  expr: Type.Unknown(),
  options: Type.Object({
    sort: Type.Optional(Type.Enum(["Asc", "Desc"])),
    nulls_first: Type.Optional(Type.Boolean()),
  }),
});
const Ordered = Type.Object({
  kind: Type.Object({ Expressions: Type.Array(Expression, { minItems: 1 }) }),
});
const unsupported = () =>
  new CommandError(
    "invalid_input",
    "Order the Snowflake result by projected column names or positions. Give an expression an alias and order by that alias.",
  );

function columnName(id: Static<typeof Identifier>) {
  return id.quote_style ? id.value : id.value.toUpperCase();
}

function columnPath(expr: unknown) {
  if (Value.Check(Column, expr)) {
    return [columnName(expr.Identifier)];
  }
  if (Value.Check(Qualified, expr)) {
    return expr.CompoundIdentifier.map(columnName);
  }
  return undefined;
}

function projected(item: unknown) {
  if (Value.Check(Alias, item)) {
    return columnName(item.ExprWithAlias.alias);
  }
  if (Value.Check(Unnamed, item)) {
    return columnPath(item.UnnamedExpr)?.at(-1);
  }
  return undefined;
}

function columns(body: unknown): unknown[] {
  if (Value.Check(Select, body)) {
    return body.Select.projection;
  }
  if (Value.Check(SetOperation, body)) {
    return columns(body.SetOperation.left);
  }
  throw unsupported();
}

const star = (item: unknown) =>
  typeof item === "object" && item !== null && ("Wildcard" in item || "QualifiedWildcard" in item);

function sourceOf(item: unknown) {
  if (Value.Check(Alias, item)) {
    return columnPath(item.ExprWithAlias.expr);
  }
  if (Value.Check(Unnamed, item)) {
    return columnPath(item.UnnamedExpr);
  }
  return undefined;
}

function includesColumn(item: unknown, path: string[]) {
  if (!star(item)) {
    return false;
  }
  if (path.length === 1 || !Value.Check(QualifiedStar, item)) {
    return true;
  }
  const table = item.QualifiedWildcard[0].ObjectName;
  return (
    table.length === path.length - 1 &&
    table.every((part, i) => columnName(part.Identifier) === path[i])
  );
}

// A qualified key belongs to its table, even if another projected column
// shares its last name. A bare key can refer to an alias or an input column.
function namedKey(path: string[], projection: unknown[]) {
  const name = path.at(-1);
  if (path.length === 1) {
    const outputs = projection.filter((item) => projected(item) === name);
    if (outputs.length > 1) {
      throw unsupported();
    }
    if (outputs.length === 1) {
      return name;
    }
  }
  const matches = projection.filter((item) => {
    const source = sourceOf(item);
    if (path.length === 1) {
      return source?.at(-1) === name;
    }
    return source?.length === path.length && source.every((part, i) => part === path[i]);
  });
  if (matches.length === 1) {
    return projected(matches[0]);
  }
  if (matches.length === 0 && projection.some((item) => includesColumn(item, path))) {
    return name;
  }
  throw unsupported();
}

function key(expr: unknown, projection: unknown[]) {
  if (Value.Check(Ordinal, expr)) {
    const n = Number(expr.Value.value.Number[0]);
    if (!Number.isSafeInteger(n) || n < 1 || projection.slice(0, n).some(star)) {
      throw unsupported();
    }
    return projected(projection[n - 1]);
  }
  const path = columnPath(expr);
  if (!path) {
    throw unsupported();
  }
  return namedKey(path, projection);
}

function term({ expr, options }: Static<typeof Expression>, projection: unknown[]) {
  const name = key(expr, projection);
  if (name === undefined || projection.filter((item) => projected(item) === name).length > 1) {
    throw unsupported();
  }
  const order = options.sort?.toUpperCase();
  const nulls =
    options.nulls_first === undefined
      ? undefined
      : options.nulls_first
        ? "NULLS FIRST"
        : "NULLS LAST";
  return [`dipper_result.${quotedName(name)}`, order, nulls].filter(Boolean).join(" ");
}

export function snowflakeOrder(body: unknown, order: unknown): string {
  if (order === undefined) {
    return "NULL";
  }
  if (!Value.Check(Ordered, order)) {
    throw unsupported();
  }
  const projection = columns(body);
  return order.kind.Expressions.map((each) => term(each, projection)).join(", ");
}
