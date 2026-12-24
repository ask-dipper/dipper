// Which of the shared drafts show on a cube of the Data page (concept/interface.md#drafts-in-the-app):
// each new or changed dimension and segment of the cube, a review of its columns, an edit of its file, and who sees it. A developer sees all of
// them, and an admin who isn't one only who sees a cube.
import type { ListedCube, ListedDraft } from "@dipper/core/browser";
import { CUBE_DRAFT_KINDS as ORDER, type CubeDraftKind } from "../../drafts/cube-kinds.ts";

/** One of a cube's drafts as its list shows it. */
export interface CubeDraftRow {
  readonly kind: CubeDraftKind;
  readonly draft: ListedDraft;
  /** What it does, such as New dimension. */
  readonly what: string;
  readonly title: string;
}

const isKind = (kind: string): kind is CubeDraftKind => ORDER.some((each) => each === kind);

/** Whether the cube already has the dimension or segment the draft is of. */
function inCube(cube: ListedCube, { kind, name }: ListedDraft): boolean {
  return kind === "segment"
    ? cube.segments.some((segment) => segment.name === name)
    : cube.columns.some((column) => column.name === name);
}

function rowOf(cube: ListedCube, draft: ListedDraft, kind: CubeDraftKind): CubeDraftRow {
  if (kind === "cube.access") {
    return { kind, draft, what: "Who sees it", title: cube.title };
  }
  if (kind === "cube.review") {
    return { kind, draft, what: "Column review of", title: cube.title };
  }
  if (kind === "cube.edit") {
    return { kind, draft, what: "Edit of", title: cube.title };
  }
  return {
    kind,
    draft,
    what: `${inCube(cube, draft) ? "Changed" : "New"} ${kind}`,
    title: draft.title ?? draft.name,
  };
}

/** The cube's drafts: dimensions first, then segments, a review of its columns, an edit of its file, and who sees it. */
export function cubeDraftRows(
  cube: ListedCube,
  drafts: readonly ListedDraft[],
): readonly CubeDraftRow[] {
  return drafts
    .flatMap((draft) => {
      const { kind, name } = draft;
      if (!isKind(kind)) {
        return [];
      }
      const whole = kind !== "dimension" && kind !== "segment";
      const ofCube = whole ? name === cube.name : name.startsWith(`${cube.name}.`);
      return ofCube ? [rowOf(cube, draft, kind)] : [];
    })
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
