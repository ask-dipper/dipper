import type { Session } from "../api.ts";

/** The kinds of draft a cube lists, by the command group that saves them. */
export type CubeDraftKind = "dimension" | "segment" | "cube.review" | "cube.edit" | "cube.access";

export const CUBE_DRAFT_KINDS: readonly CubeDraftKind[] = [
  "dimension",
  "segment",
  "cube.review",
  "cube.edit",
  "cube.access",
];

/** The kinds of draft the person may publish, and so sees on the page. */
export function cubeDraftKinds(session: Pick<Session, "role" | "admin">): CubeDraftKind[] {
  if (session.role === "developer") {
    return [...CUBE_DRAFT_KINDS];
  }
  return session.admin ? ["cube.access"] : [];
}
