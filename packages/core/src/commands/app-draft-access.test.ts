// Who may run each draft command: editors only, on an app they can see
// (concept/edit-lifecycle.md#who-can-edit-and-publish). The lock's rule is in apps/permissions.ts.
import { describe, expect, it } from "vitest";
import { git } from "../repo/git.ts";
import { failed } from "./client-repo.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

/** Each draft command with input that passes its schema, given a commit of the sales app. */
function calls(commit: string): [string, Record<string, unknown>][] {
  const app = "sales";
  return [
    ["app.edit", { app, ops: [{ op: "component.remove", id: "margin" }] }],
    ["app.draft.get", { app }],
    ["app.draft.undo", { app, change: "c1" }],
    ["app.discard", { app }],
    ["app.publish", { app }],
    ["app.restore_version", { app, commit }],
  ];
}

describe("the draft commands", () => {
  it("refuse viewers, and hide an app from people who can't see it", async () => {
    const repo = await draftsRepo(fake.cube);
    const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
    for (const [name, input] of calls(commit)) {
      await expect(repo.run("sam@acme.com", name, input)).resolves.toEqual(
        failed("forbidden", `${name} needs the editor role or higher.`),
      );
      await expect(repo.run("ana@acme.com", name, input)).resolves.toEqual(
        failed("not_found", "There is no app sales."),
      );
    }
  });
});
