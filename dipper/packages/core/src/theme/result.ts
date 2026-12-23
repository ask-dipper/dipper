// What theme.get returns, as schemas with no Node modules, so browser code can parse it too.
import Type, { type Static } from "typebox";
import { Member } from "../cube/schema.ts";

/** Mapped slots by dimension, such as orders.channel, then by value. */
export const SlotMap = Type.Record(
  Member,
  Type.Record(Type.String(), Type.Integer({ minimum: 1, maximum: 8 })),
  { additionalProperties: false },
);
export type SlotMap = Static<typeof SlotMap>;

/** CSS variables by name, such as "--chart-1": "#1f5fae". */
const ChartVariables = Type.Record(Type.String(), Type.String());

export const ThemeResult = Type.Object({
  chart: Type.Object({ light: ChartVariables, dark: ChartVariables }),
  colors: SlotMap,
});
export type ThemeResult = Static<typeof ThemeResult>;
