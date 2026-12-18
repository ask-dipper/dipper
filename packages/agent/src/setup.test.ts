import { chmod, link, mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { openAgent } from "./index.ts";
import * as judging from "./hooks/judge.ts";
import { expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openModels, openStorage } from "./setup.ts";

const dataFolder = async () => mkdtemp(join(tmpdir(), "dipper-storage-"));

it("keeps the conversation database private on creation and when reopening an existing store", async () => {
  const dir = await dataFolder();
  const folder = join(dir, "agent");
  const file = join(folder, "pi.sqlite");
  const openAndCheck = async () => {
    const storage = await openStorage(dir);
    try {
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  };
  await openAndCheck();
  await chmod(folder, 0o755);
  await chmod(file, 0o644);
  await openAndCheck();
});

it("leaves another directory and any linked files alone", async () => {
  const dir = await dataFolder();
  const sibling = await dataFolder();
  await chmod(sibling, 0o755);
  await symlink(sibling, join(dir, "agent"));
  expect(await rejectionOf(openStorage(dir))).toBeInstanceOf(Error);
  expect((await stat(sibling)).mode & 0o777).toBe(0o755);
  const existing = join(sibling, "existing");
  await writeFile(existing, "");
  await chmod(existing, 0o644);
  for (const makeLink of [link, symlink]) {
    const other = await dataFolder();
    await mkdir(join(other, "agent"));
    await makeLink(existing, join(other, "agent", "pi.sqlite"));
    expect(await rejectionOf(openStorage(other))).toBeInstanceOf(Error);
    expect((await stat(existing)).mode & 0o777).toBe(0o644);
  }
});

it("checks recovery files before handing the database to SQLite", async () => {
  const dir = await dataFolder();
  const folder = join(dir, "agent");
  await mkdir(folder);
  const other = join(dir, "other");
  await writeFile(other, "");
  await chmod(other, 0o644);
  await symlink(other, join(folder, "pi.sqlite-wal"));
  expect(await rejectionOf(openStorage(dir))).toBeInstanceOf(Error);
  expect((await stat(other)).mode & 0o777).toBe(0o644);
});

it("defaults hosted app summaries to the OpenAI fast model", async () => {
  const agent = await openAgent({
    repoDir: "fixtures/client",
    cube: { apiUrl: "http://localhost", secret: "test" },
  });
  try {
    expect(agent.summaryWriter?.model).toBe("openai/gpt-6.2-sol");
  } finally {
    await agent.close();
  }
});

it("honors the workspace fast model for app summaries even with local Codex chat", async () => {
  const repoDir = await dataFolder();
  const config = { repoDir, cube: { apiUrl: "http://localhost", secret: "test" } };
  try {
    await writeFile(
      join(repoDir, "dipper.config.yaml"),
      "timezone: UTC\nmodels: { fast: faux/brief }\n",
    );
    const onAlert = vi.fn();
    const agent = await openAgent(
      { ...config, piAuthFile: join(repoDir, "empty.json") },
      { model: "openai-codex/gpt-6.1-sol", installedModelsOnly: true, onAlert },
    );
    try {
      expect(agent.summaryWriter?.model).toBe("faux/brief");
      expect(agent.summaryWriter?.alert).toBe(onAlert);
    } finally {
      await agent.close();
    }
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

async function cacheCodexModel(dir: string, id: string) {
  const [sample] = openaiCodexProvider().getModels();
  if (!sample) {
    throw new Error("Missing sample model");
  }
  const model = { ...sample, id };
  await writeFile(
    join(dir, "models-store.json"),
    JSON.stringify({ "openai-codex": { lastModified: Date.UTC(2099, 0, 1), models: [model] } }),
  );
  return model;
}

it("defaults app summaries to the fast Codex model in the local web:chat catalog", async () => {
  const dir = await dataFolder();
  try {
    await cacheCodexModel(dir, "gpt-6.2-sol");
    const agent = await openAgent(
      {
        repoDir: "fixtures/client",
        cube: { apiUrl: "http://localhost", secret: "test" },
        piAuthFile: join(dir, "empty.json"),
      },
      { model: "openai-codex/gpt-6.2-sol", installedModelsOnly: true },
    );
    try {
      expect(agent.summaryWriter?.model).toBe("openai-codex/gpt-6.2-sol");
      expect(agent.summaryWriter?.supportsImages).toBe(true);
    } finally {
      await agent.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("constructs the experiment agent from installed definitions without other providers or a write judge", async () => {
  const dir = await mkdtemp(join(tmpdir(), "offline-models-"));
  const catalog = vi.spyOn(ModelRuntime, "create");
  const judge = vi.spyOn(judging, "jevJudge");
  const outbound = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected network access"));
  try {
    const agent = await openAgent(
      {
        repoDir: "fixtures/client",
        cube: { apiUrl: "http://localhost:4000/cubejs-api/v1", secret: "test" },
        piAuthFile: join(dir, "empty.json"),
      },
      { model: "openai-codex/gpt-6-astra", installedModelsOnly: true },
    );
    try {
      expect(agent.thinking()?.levels).toContain("low");
      expect(agent.summaryWriter?.model).toBe("openai-codex/gpt-6.1-sol");
    } finally {
      await agent.close();
    }
    expect(catalog).toHaveBeenCalledWith(
      expect.objectContaining({
        allowModelNetwork: false,
        refreshOnCreate: false,
        authPath: join(dir, "empty.json"),
      }),
    );
    expect(outbound).not.toHaveBeenCalled();
    expect(judge).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  }
});

it("experiment models include the offline Pi catalog but not local provider overrides", async () => {
  const dir = await mkdtemp(join(tmpdir(), "acme-models-"));
  try {
    const id = "synthetic-catalog-model";
    const sample = await cacheCodexModel(dir, id);
    const other = "https://never.example/override";
    await writeFile(
      join(dir, "models.json"),
      JSON.stringify({ providers: { "openai-codex": { baseUrl: other } } }),
    );
    const models = await openModels(join(dir, "auth.json"), true);
    expect(models.getModel("openai-codex", id)?.baseUrl).toBe(sample.baseUrl);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
