// What the dbt.* commands share between a model, a snapshot, and a seed (dbt-commands.ts).
import Type, { type TLiteral, type TObject, type TProperties, type TString } from "typebox";

/** A file a draft writes, with its whole text. */
export const WholeFile = Type.Object({
  file: Type.String({ description: "The file's path in the client repo." }),
  text: Type.String({ description: "The file's whole text as publishing would write it." }),
});

/** One kind's input to a dbt.* command: the kind and name the draft.* commands take, and its own fields. */
export const ofKind = <K extends string, P extends TProperties>(
  kind: K,
  name: TString,
  fields: P,
): TObject<{ kind: TLiteral<K>; name: TString } & P> =>
  Type.Object({ kind: Type.Literal(kind), name, ...fields }, { additionalProperties: false });
