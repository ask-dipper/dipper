// What the export stack tests share: folders of their own, and a server hosted with sign-in, whose
// pages Dipper's own browser opens with a render token.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  memoryAudit,
  readTestStack,
  type Config,
  type Context,
  type Surface,
} from "@dipper/core";
import { startServer } from "../src/server.ts";
import { portOf } from "./http-harness.ts";
import { copyRepoSnapshot } from "./repo-copy.ts";
import { fakeSignIn } from "./sign-in-harness.ts";

const settings = readTestStack();

/** A data folder and a copy of the client repo in this folder, for a test that writes. */
export async function isolatedDirs(root: string): Promise<{ dataDir: string; repoDir: string }> {
  const dataDir = join(root, "data");
  const repoDir = join(root, "repo");
  await mkdir(dataDir, { recursive: true });
  await copyRepoSnapshot(settings.repoDir, repoDir);
  return { dataDir, repoDir };
}

/** Three weeks of Acme's made-up orders (`pnpm acme`). */
export const inputs = { range: { operator: "between", start: "2025-02-24", end: "2025-03-16" } };

export interface Hosted {
  readonly config: Config;
  readonly context: (email: string, surface: Surface) => Promise<Context>;
  readonly close: () => Promise<void>;
}

/** Starts a hosted server over folders of its own. */
export async function startHosted(): Promise<Hosted> {
  const root = await mkdtemp(join(tmpdir(), "hosted-export-"));
  const { dataDir, repoDir } = await isolatedDirs(root);
  const hosted = {
    ...settings,
    dataDir,
    repoDir,
    webUrl: "http://127.0.0.1:0",
    publicUrl: "https://acme.dipper.example",
    auth: { secret: "hosted-stack-test-secret-with-32-plus-chars" },
  };
  const signIn = fakeSignIn({ methods: ["email"] });
  const server: Server = await startServer(hosted, { dev: false, signIn });
  const config = { ...hosted, webUrl: `http://127.0.0.1:${String(portOf(server))}` };
  return {
    config,
    // Writes need an audit log, which a signed-in workspace gets from its stores, not its config.
    context: async (email, surface) => ({
      ...(await contextFor(config, email, surface)),
      audit: memoryAudit(),
    }),
    close: async () => {
      server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
