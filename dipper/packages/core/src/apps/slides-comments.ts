// Where a slide deck's comments are kept: beside its app.yaml, and outside the file's own changes.
import { rm } from "node:fs/promises";
import { join } from "node:path";

export function commentsPath(repoDir: string, appId: string): string {
  return join(repoDir, "apps", appId, "slide-comments.json");
}

/** Clears the comments of a deck that is gone, so a later one of its id never shows them. */
export async function forgetSlideComments(repoDir: string, appId: string): Promise<void> {
  await rm(commentsPath(repoDir, appId), { force: true });
}
