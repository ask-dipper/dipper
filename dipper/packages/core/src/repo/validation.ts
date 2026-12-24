// Inputs and file reports shared by repository checks and individual publish checks.
import type { CubeConnection } from "../cube/client.ts";
import type { Weekday } from "../dates/calendar.ts";
import type { FileReport } from "./files.ts";

export interface Repo {
  readonly repoDir: string;
  readonly cube: CubeConnection;
  readonly weekStart: Weekday;
  /** The names used to check the model across every group and scope in access.yaml. */
  readonly groups: readonly string[];
  /** The scopes among them. A member that only a scope shows never stops an app being shared. */
  readonly scopes?: readonly string[];
  /** The scopes each group carries, which everyone in the group holds. */
  readonly carried?: ReadonlyMap<string, readonly string[]>;
  /** The groups and scopes each person has, by their email in lowercase. */
  readonly people?: ReadonlyMap<string, readonly string[]>;
}

interface Invalid {
  readonly ok: false;
  readonly problems: readonly string[];
}

interface Files<T> {
  readonly listIds: (repoDir: string) => Promise<string[]>;
  readonly file: (id: string) => string;
  readonly read: (
    repoDir: string,
    id: string,
    weekStart: Weekday,
  ) => Promise<T | Invalid | undefined>;
}

/** Only valid files need cross-checks. Keep list order and report no problems for a vanished file. */
export async function reportEach<T extends { readonly ok: true }>(
  { repoDir, weekStart }: Repo,
  { listIds, file, read }: Files<T>,
  crossCheck: (checked: T) => Promise<readonly string[]>,
): Promise<FileReport[]> {
  const ids = await listIds(repoDir);
  return Promise.all(
    ids.map(async (id) => {
      const checked = await read(repoDir, id, weekStart);
      const problems = checked?.ok === true ? await crossCheck(checked) : (checked?.problems ?? []);
      return { file: file(id), problems };
    }),
  );
}
