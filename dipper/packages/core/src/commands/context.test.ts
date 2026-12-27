import { expect, it } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import { runCommand } from "../registry.ts";
import { clientRepoWith, contextIn } from "../test/client-repo.ts";

const surfaces: Surface[] = [
  { name: "web", via: "session" },
  { name: "cli", via: "process", scope: "write" },
  { name: "chat" },
  { name: "mcp", scope: "write" },
  { name: "schedule" },
];

it("lets every surface that can publish change a brief with no contacts to overwrite", async () => {
  const repoDir = await clientRepoWith("context.md", "We sell tents.", false);
  const admin = contextIn(repoDir, "maya@acme.com", {
    apiUrl: "http://127.0.0.1:1",
    secret: "test",
  });
  for (const surface of surfaces) {
    const text = `Use [email] in the ${surface.name} template.\n`;
    expect(await runCommand("context.publish", { text }, { ...admin, surface })).toMatchObject({
      ok: true,
      result: { text },
    });
  }
});
