import Type, { type TSchema, type TObject, type TString } from "typebox";

/** A stored draft: its definition and who last changed it. */
export function draftBody<D extends TSchema>(
  definition: D,
): TObject<{
  name: TString;
  definition: D;
  by: TString;
  at: TString;
}> {
  return Type.Object({ name: Type.String(), definition, by: Type.String(), at: Type.String() });
}

export const Version = Type.Integer({
  description: "The draft's version, which counts up with each change. Name it when you publish.",
});

/** The version of a draft the caller read. */
export const ReadVersion = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version as you last read it, from the draft command or its get. Refused if the draft changed since, so nobody acts on a draft they haven't seen. Left out, the draft is taken as it is now.",
  }),
);
