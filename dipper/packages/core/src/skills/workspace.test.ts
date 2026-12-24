import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CONFIG_FILE } from "../client-config.ts";
import { contextIn, fixtureRepo } from "../commands/client-repo.ts";
import { repoText } from "../repo/files.ts";
import { failure } from "../test/command-error.ts";
import { inspectSkill } from "./inspect.ts";
import { updateSkill } from "./workspace.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SKILL = "skill:set-up-dipper";

async function acme() {
  const repoDir = await fixtureRepo();
  const context = contextIn(repoDir, "maya@acme.com", CUBE);
  const turn = async (enabled: boolean) => {
    const { id, version } = await inspectSkill(context, SKILL);
    return updateSkill(context, { id, version, enabled });
  };
  return { repoDir, turn, config: async () => (await repoText(repoDir, CONFIG_FILE)) ?? "" };
}

it("switches a built-in skill off without touching the config's other lines", async () => {
  const { turn, config } = await acme();
  const before = (await config()).split("\n");
  await turn(false);
  const after = (await config()).split("\n");
  expect(after).toContain("    - set-up-dipper");
  expect(before.filter((line) => !after.includes(line))).toEqual([]);
  expect((await turn(true)).enabled).toBe(true);
});

it("won't switch a skill while the config has something Dipper can't read", async () => {
  const { repoDir, turn, config } = await acme();
  const broken = (await config()).replace("week_start: monday", "week_start: someday");
  await writeFile(join(repoDir, CONFIG_FILE), broken);
  expect((await failure(turn(false))).message).toStartWith("Fix dipper.config.yaml first.");
  expect(await config()).toBe(broken);
});
