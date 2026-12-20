import { readFileSync } from "node:fs";
import { CommandError } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import { membersOf, type Located, type ModelCube } from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { peersAround } from "../model/reads.ts";
import { peersFlag, peersShow, readersOf } from "../model/visibility.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { repoText } from "../repo/files.ts";

const FILE = "model/cubes/geo.yml";

/** Pinned, public reference SQL. Works on read-only warehouses, without a load or API key. */
export function geoCubeText(): string {
  return readFileSync(new URL("./geo.yml", import.meta.url), "utf8");
}

// app.check uses the same release as the map, even for datasets on a client's own model.
let codes: Set<string> | undefined;
export function metroCodes(): ReadonlySet<string> {
  codes ??= new Set([...geoCubeText().matchAll(/\('(\d{5})',/g)].map((match) => match[1] ?? ""));
  return codes;
}

// Grouping measures by geo.metro_code exposes the source key even if the source
// dimension itself is masked or hidden. Check the column before running a draft.
export function checkMetroAccess(
  model: readonly Located[],
  home: ModelCube,
  mart: Mart | undefined,
  column: string,
): void {
  const peers = peersAround(model, home);
  const name = column.toLowerCase();
  const readers = new Set(readersOf(home, column));
  const matching = membersOf(home).filter(
    (m) => readers.has(m.name) || m.name.toLowerCase() === name,
  );
  const flagged = mart?.columns.some((c) => c.name.toLowerCase() === name && c.pii === true);
  if (flagged === true || matching.some((m) => isPersonal(m.meta)) || peersFlag(peers, column)) {
    throw new CommandError(
      "forbidden",
      `${home.name}.${column} is marked as personal data. Join geo only on a non-personal metro CBSA code, never a postal code.`,
    );
  }
  const groups = home.access_policy?.map((entry) => entry.group) ?? [EVERYONE];
  const allowed = groups.every(
    (group) =>
      group !== undefined &&
      peersShow(peers, group, column) &&
      matching.every((m) => m.public !== false && sees(home, group, m.name)),
  );
  if (!allowed || home.extends !== undefined) {
    throw new CommandError(
      "forbidden",
      `Joining geo could expose ${home.name}.${column} to people who cannot see it. Use a metro code visible to every group that can read this cube.`,
    );
  }
}

/** Never replace a client's own geography or commandeer a file that defines other cubes. */
export async function missingGeoCube(
  repoDir: string,
  model: readonly Located[],
): Promise<DraftFile | undefined> {
  if (
    model.some(({ cube }) => cube.name === "geo") ||
    (await repoText(repoDir, FILE)) !== undefined
  ) {
    return undefined;
  }
  return { file: FILE, text: geoCubeText() };
}
