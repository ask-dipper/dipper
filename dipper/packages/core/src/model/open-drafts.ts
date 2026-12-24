// A cube's drafts keep their original names until published or discarded. Renaming and removing
// a cube consult the same drafts that mark its members as changing in lineage (concept/metrics.md).
import type { Context } from "../command.ts";

// Preserve the order in which rename and removal report the drafts in their way.
const MEMBER_KINDS = ["metric", "segment", "dimension"] as const;
type MemberKind = (typeof MEMBER_KINDS)[number];

interface MemberDraft {
  readonly kind: MemberKind;
  readonly name: string;
  readonly cube: string;
}

/** Whether a cube or member name is in use by a draft of that kind. */
export async function hasNamedDraft(
  context: Context,
  kind: MemberKind | "cube",
  name: string,
): Promise<boolean> {
  const drafts = (await context.draftStores?.[kind]?.list()) ?? [];
  return drafts.some((draft) => draft.name === name);
}

/** Open member drafts and the cubes they would change, across all three kinds of member. */
export async function memberDrafts(context: Context): Promise<MemberDraft[]> {
  const byKind = await Promise.all(
    MEMBER_KINDS.map(async (kind) => {
      const drafts = (await context.draftStores?.[kind]?.list()) ?? [];
      return drafts.map(({ name, definition }) => ({ kind, name, cube: definition.cube }));
    }),
  );
  return byKind.flat();
}

/** Every draft that would lose its cube if the cube were renamed or removed. */
export async function draftedOn(context: Context, cube: string): Promise<string[]> {
  const [members, audiences, reviews] = await Promise.all([
    memberDrafts(context),
    context.draftStores?.["cube.access"]?.list(),
    context.draftStores?.["cube.review"]?.list(),
  ]);
  return [
    ...members
      .filter((draft) => draft.cube === cube)
      .map(({ kind, name }) => `the draft of the ${kind} ${name}`),
    ...(audiences ?? [])
      .filter(({ definition }) => definition.cube === cube)
      .map(() => "the draft of who sees it"),
    ...(reviews ?? [])
      .filter(({ definition }) => definition.cube === cube)
      .map(() => "the review of its columns"),
  ];
}
