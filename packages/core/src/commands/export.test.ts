import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import type { Capture } from "../apps/render.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

it("stops the browser when the person stops waiting for the file", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const { signal } = new AbortController();
  const result = await runCommand(
    "export.app",
    { app: "sales", format: "pdf" },
    {
      ...repo.as("li@acme.com"),
      webUrl: "http://127.0.0.1:5173",
      signal,
      capture: async (capture) => {
        captures.push(capture);
        return Promise.resolve(Buffer.from("%PDF-"));
      },
    },
  );
  expect(result).toMatchObject({ ok: true });
  expect(captures[0]?.signal).toBe(signal);
});
