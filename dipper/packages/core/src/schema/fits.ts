// Whether outside data fits one of core's schemas, for a package that installs no schema library of
// its own, such as the CLI.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

export type { Static, TSchema };

export const fits = <S extends TSchema>(schema: S, value: unknown): value is Static<S> =>
  Value.Check(schema, value);
