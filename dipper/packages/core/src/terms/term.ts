// What term.list returns, as a schema with no Node modules, so browser code can parse it too
// (concept/metrics.md#terms). file.ts reads the terms.
import Type, { type Static } from "typebox";

export const Term = Type.Object({
  id: Type.String({ description: "The term's id in terms.yml, such as wholesale_account." }),
  title: Type.String({ description: "The name people see." }),
  aliases: Type.Optional(
    Type.Array(Type.String(), {
      description: "Other words people use for it, such as stockist for wholesale account.",
    }),
  ),
  description: Type.String({ description: "What the word means to the brand." }),
});
export type Term = Static<typeof Term>;
