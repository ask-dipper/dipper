// Neither branch contacts a provider or opens a credential file.
import { expect, it, vi } from "bun:test";

const developer = vi.fn(async () => Promise.resolve({ kind: "local" }));
const providers = vi.fn(() => ({ kind: "hosted" }));
let localLoads = 0;
await vi.mock("@earendil-works/pi-coding-agent", () => {
  localLoads += 1;
  return { ModelRuntime: { create: developer } };
});
await vi.mock("@earendil-works/pi-ai/providers/all", () => ({ builtinModels: providers }));

it("loads the personal credential runtime only on a developer's explicit local path", async () => {
  const { openModels } = await import("./setup.ts");
  expect(await openModels(undefined)).toMatchObject({ kind: "hosted" });
  expect(providers).toHaveBeenCalledTimes(1);
  expect(localLoads).toBe(0);
  expect(developer).not.toHaveBeenCalled();
  expect(await openModels("/example/local.json")).toMatchObject({ kind: "local" });
  expect(localLoads).toBe(1);
  expect(developer).toHaveBeenCalledWith({
    authPath: "/example/local.json",
    modelsPath: null,
    allowModelNetwork: true,
    modelRefreshTimeoutMs: 5000,
  });
});
