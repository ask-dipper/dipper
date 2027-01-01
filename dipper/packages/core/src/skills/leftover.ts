// Skills that used to apply by themselves. Nothing follows one now: how an app must be changed is
// written on the app or in the workspace's settings (concept/apps.md#instructions).
import Type from "typebox";
import { Value } from "typebox/value";

/** An old scope that names something narrower than the workspace. */
const ForSubjects = Type.Object({
  subjects: Type.Array(Type.Object({ kind: Type.String() }), { minItems: 1 }),
});

interface OldFields {
  readonly activation?: unknown;
  readonly applies?: unknown;
  readonly access?: { readonly groups: readonly string[] };
}

/** What to do with a skill that applied by itself, or undefined for one people ask for. */
export function leftoverProblem({ activation, applies, access }: OldFields): string | undefined {
  if (activation !== "automatic") {
    return undefined;
  }
  const forApp =
    Value.Check(ForSubjects, applies) && applies.subjects.every(({ kind }) => kind !== "workspace");
  const place = forApp
    ? "the instructions of the app it was for"
    : "the workspace's instructions setting, or one app's instructions";
  const limited =
    access === undefined
      ? ""
      : ` Only some groups could read this skill (${access.groups.join(", ")}), but everyone who can open an app can read its instructions, so check its words before you move them.`;
  return `Skills no longer apply by themselves, so Dipper ignores this one. Move its text to ${place}, then delete this file. Or make it a skill people ask for: take type, activation and applies out of its front matter.${limited}`;
}
