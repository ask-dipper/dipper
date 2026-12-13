import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { clientRepo, contextIn } from "../commands/client-repo.ts";
import { fileAppDrafts } from "../apps/drafts/draft.ts";
import { memoryAlerts } from "../alerts/store.ts";
import { memoryRoutines } from "../routines/store.ts";
import { runCommand } from "../registry.ts";

export interface LibraryFixture {
  readonly as: (who: string, options?: Partial<Context>) => Context;
  readonly call: (
    who: string,
    name: string,
    input?: object,
    options?: Partial<Context>,
  ) => ReturnType<typeof runCommand>;
  readonly repoDir: string;
  readonly libraryDir: string;
}
export async function libraryFixture(history = false): Promise<LibraryFixture> {
  const repoDir = await clientRepo(history);
  const libraryDir = await mkdtemp(join(tmpdir(), "dipper-library-"));
  const drafts = fileAppDrafts(join(libraryDir, "drafts"));
  const alerts = memoryAlerts();
  const routines = memoryRoutines();
  const as = (who: string, options: Partial<Context> = {}): Context => ({
    ...contextIn(repoDir, `${who}@acme.com`, { apiUrl: "http://127.0.0.1:1", secret: "test" }),
    libraryDir,
    drafts,
    alerts,
    routines,
    ...options,
  });
  const call = async (
    who: string,
    name: string,
    input: object = {},
    options: Partial<Context> = {},
  ) => runCommand(name, input, as(who, options));
  return { as, call, repoDir, libraryDir };
}
