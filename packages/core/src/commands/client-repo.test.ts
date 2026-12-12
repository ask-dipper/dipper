import { expect, it } from "bun:test";
import { git } from "../repo/git.ts";
import { clientRepo } from "./client-repo.ts";

it("keeps automatic Git maintenance from changing the temporary repos while they are copied", async () => {
  const repo = await clientRepo(true);
  const auto = await git(repo, [
    "config",
    "--local",
    "--default",
    "true",
    "--get",
    "maintenance.auto",
  ]);
  expect(auto.trim()).toBe("false");
});
