import { cp, mkdir, mkdtemp, realpath } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { memoryStores, type Config } from "@dipper/core";
import { tempFolder } from "../../../scripts/test/temp-folder.ts";
import { submitFixtureKey } from "./source-form.ts";
import { testConfig } from "./server-harness.ts";

const DEVELOPER = "dev@e2e.test";
const input = {
  source: "e2e_petstore",
  confirmed: { file: "e2e_petstore.json", hosts: ["petstore.e2e.test"] },
  values: { api_key: "special-key" },
};

/** The folders stack/e2e.sh makes, with no Docker beside them. */
async function scratch(): Promise<Config> {
  const dataDir = await realpath(await mkdtemp(join(await tempFolder(), "dipper-e2e.")));
  const repoDir = join(dataDir, "client");
  await cp(join(import.meta.dirname, "../../../stack/e2e/client"), repoDir, { recursive: true });
  const settingsDir = join(dataDir, "sources");
  await mkdir(settingsDir);
  const contract = join(dataDir, "contract.json");
  return testConfig({ dataDir, repoDir, sources: { contract, settingsDir, repoDir } });
}

const report = (error: unknown): void => {
  throw error;
};

test("the scratch server records the key it sets in the action log it is given", async () => {
  const stores = memoryStores(report, { testAudit: true });
  const reply = await submitFixtureKey(await scratch(), stores, { email: DEVELOPER, input });
  expect(reply).not.toContain("audit log");
  const actions = await stores.audit?.list({});
  expect(actions).toMatchObject([{ command: "source.key.set", person: DEVELOPER }]);
});

test("without an action log, the scratch server still refuses the key", async () => {
  const reply = await submitFixtureKey(await scratch(), memoryStores(report), {
    email: DEVELOPER,
    input,
  });
  expect(reply).toContain("needs the audit log");
});
