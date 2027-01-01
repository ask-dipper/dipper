// What the dbt.* commands share between a model, a snapshot, and a seed (dbt-commands.ts).
import Type, { type TLiteral, type TObject, type TProperties, type TString } from "typebox";
import { CommandError } from "../errors.ts";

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

/**
 * What dbt.get returns for one kind: what the client repo has, and the open draft as the kind shows
 * it. Throws not_found when there is neither.
 */
export async function readKind<P, D, V>(
  { noun, name }: { readonly noun: string; readonly name: string },
  reads: readonly [
    published: Promise<P | undefined>,
    stored: Promise<{ readonly version: number; readonly draft?: D | undefined }>,
  ],
  view: (draft: D, version: number) => V | Promise<V>,
): Promise<{ result: { name: string; published?: P; draft?: V } }> {
  const [published, { version, draft }] = await Promise.all(reads);
  if (published === undefined && draft === undefined) {
    throw new CommandError(
      "not_found",
      `No dbt ${noun} named ${name} was found in the client repo, published or as an open draft.`,
    );
  }
  return {
    result: {
      name,
      ...(published === undefined ? {} : { published }),
      ...(draft === undefined ? {} : { draft: await view(draft, version) }),
    },
  };
}
