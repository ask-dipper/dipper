import { describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import { startFakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, SALES } from "./client-repo.ts";

describe("catalog batch lookup", () => {
  it("describes multiple commands in one call and lists missing ones", async () => {
    const fake = await startFakeCube();
    const repoDir = await clientRepo(false, SALES);
    try {
      const context = contextIn(repoDir, "sam@acme.com", fake.cube);
      const reply = await runCommand(
        "command.describe",
        { names: ["app.get", "dataset.run", "no.such"] },
        context,
      );
      expect(reply).toMatchObject({
        ok: true,
        result: {
          commands: [
            { name: "app.get", effects: "read", input: { type: "object" } },
            { name: "dataset.run", effects: "read", input: { type: "object" } },
          ],
          missing: ["no.such"],
        },
      });
    } finally {
      fake.close();
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it("includes compact input schemas when command.list passes includeInput", async () => {
    const fake = await startFakeCube();
    const repoDir = await clientRepo(false, SALES);
    try {
      const context = contextIn(repoDir, "sam@acme.com", fake.cube);
      const reply = await runCommand(
        "command.list",
        { group: "calendar", includeInput: true },
        context,
      );
      expect(reply).toMatchObject({
        ok: true,
        result: {
          commands: [
            {
              name: "calendar.get",
              effects: "read",
              role: "viewer",
              input: { type: "object" },
            },
          ],
        },
      });
    } finally {
      fake.close();
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
