// Where the latest run of each custom app's saved checks is kept, with the fingerprint of the
// version it covered (concept/custom-apps.md#testing-a-custom-app).
import { CustomSavedChecks } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { fileStore, type Report } from "../../drafts/file.ts";
import { memoryDrafts, type Store } from "../../drafts/store.ts";
import { strict } from "../../strict.ts";

/** The latest run of one app's saved checks. */
const CheckRun = Type.Object(
  {
    ...CustomSavedChecks.properties,
    ranAt: Type.String(),
    by: Type.String(),
    packageHash: Type.String(),
  },
  strict,
);
export type CheckRun = Static<typeof CheckRun>;
export type CheckRunStore = Store<CheckRun>;

export function fileCheckRuns(dir: string, report?: Report): CheckRunStore {
  return fileStore(dir, (value): value is CheckRun => Value.Check(CheckRun, value), report);
}

export const memoryCheckRuns = (): CheckRunStore => memoryDrafts<CheckRun>();
