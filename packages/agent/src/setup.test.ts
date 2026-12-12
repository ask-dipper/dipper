import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { it, expect, vi } from "vitest";
import { openAgent } from "./index.ts";
import * as judging from "./hooks/judge.ts";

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
      { model: "openai-codex/gpt-6.1-sol", installedModelsOnly: true },
    );
    try {
      expect(agent.thinking()?.levels).toContain("low");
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
