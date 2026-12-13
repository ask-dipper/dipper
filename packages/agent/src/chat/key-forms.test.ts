// A conversation keeps the question that led to a key form. Its old status
// must never invite someone to overwrite a key another developer has saved.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it, onTestFinished } from "bun:test";
import { sharedCube } from "../test/fixture-hooks.ts";
import { runs, testAgent, testRepo } from "../test/fixtures.ts";
import { rulesFirst } from "../test/rules-first.ts";

const cube = sharedCube();
const DEV = "dev@acme.com";
const FILE = "bigquery_vendor.json";
const DESTINATION = "bigquery.googleapis.com";

function contractFor(host: string): string {
  const file = "bigquery_<connection>.json";
  const field = {
    name: "service_account",
    label: "Service account",
    description: "The JSON key.",
    secret: true,
    required: true,
    kind: "json",
  };
  return JSON.stringify({
    client_yaml: { cadences: [], lanes: {}, settings: { sources: ["bigquery"] } },
    startable_jobs: { by_source: {} },
    secrets_folder: {
      files: { bigquery: file },
      forms: { [file]: { hosts: [host], fields: [field] } },
    },
  });
}

async function opened() {
  const repoDir = await testRepo();
  onTestFinished(async () => rm(repoDir, { recursive: true, force: true }));
  const settingsDir = await mkdtemp(join(tmpdir(), "dipper-status-"));
  onTestFinished(async () => rm(settingsDir, { recursive: true, force: true }));
  const contract = join(settingsDir, "contract.json");
  await writeFile(contract, contractFor(DESTINATION));
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.apiUrl,
    sources: { contract, settingsDir },
    responses: rulesFirst([
      runs("source.key.form", { source: "bigquery", connection: "vendor" }, "key"),
      fauxAssistantMessage("Enter your key in the form."),
    ]),
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(DEV);
  await agent.send(DEV, id, { text: "Set up BigQuery." });
  await agent.idle(DEV, id);
  const read = async () => agent.get(DEV, id);
  const form = async () =>
    (await read())?.history.flatMap((item) =>
      item.type === "tool_result" && item.keyForm !== undefined ? [item.keyForm] : [],
    )[0];
  expect(await form()).toMatchObject({ file: FILE, connection: "vendor", key: { set: false } });
  return { repoDir, settingsDir, contract, read, form };
}

it("shows current status and setter for a saved connection without reading the key", async () => {
  const { settingsDir, read, form } = await opened();
  const file = join(settingsDir, FILE);
  await writeFile(file, "unreadable-test-credential", { mode: 0o000 });
  const note = { setBy: "other@acme.com", setAt: "2026-11-18T12:00:00Z", hosts: [DESTINATION] };
  await mkdir(join(settingsDir, ".dipper"), { mode: 0o700 });
  await writeFile(join(settingsDir, ".dipper", FILE), JSON.stringify(note), { mode: 0o600 });
  expect((await form())?.key).toEqual({ set: true, ...note });
  expect(JSON.stringify(await read())).not.toContain("unreadable-test-credential");
  await rm(file);
  expect((await form())?.key).toEqual({ set: false });
});

it("retires a form when its destination changes or its setup disappears", async () => {
  const { contract, read, form } = await opened();
  await writeFile(contract, contractFor("changed.example"));
  expect(await form()).toBeUndefined();
  await rm(contract);
  expect(await form()).toBeUndefined();
  expect((await read())?.history[0]).toMatchObject({ text: "Set up BigQuery." });
});

it("keeps a developer’s earlier question but withdraws the form when they lose that role", async () => {
  const { repoDir, form, read } = await opened();
  const access = join(repoDir, "access.yaml");
  const current = await readFile(access, "utf8");
  await writeFile(
    access,
    current.replace(`email: ${DEV}, role: developer`, `email: ${DEV}, role: editor`),
  );
  expect(await form()).toBeUndefined();
  expect((await read())?.history[0]).toMatchObject({ text: "Set up BigQuery." });
});
