// What publishing a dbt model's draft does, in Dipper's own words, for whoever is asked to allow
// it (concept/commands.md, "The in-app agent asks before a write").
import { changedByCaller, codeSummaryOf, UNDESCRIBED } from "../drafts/versioned.ts";
import { chainFiles } from "./below.ts";
import { DBT_DRAFTS } from "./stored.ts";

/**
 * What the question before a publish says beyond the usual: the drafts below that it carries, each
 * with its version and who last changed it, since one may be another developer's. Nothing for a
 * draft that carries none.
 */
export const dbtDraftSummary = codeSummaryOf(
  DBT_DRAFTS,
  async ({ name, version, definition }, context) => {
    const { below } = await chainFiles(context, definition);
    if (below.length === 0) {
      return UNDESCRIBED;
    }
    const carried = below.map(({ kind, kept }) => {
      const label =
        kind === "dbt.seed" ? "dbt seed " : kind === "dbt.snapshot" ? "dbt snapshot " : "";
      return `${label}${kept.name} (version ${String(kept.version)}, last changed by ${kept.by})`;
    });
    return {
      summary: `Publishes the dbt model ${name}, version ${String(version)}, in one commit with these drafts: ${carried.join(", ")}.`,
      othersEdit: below.some(({ kept }) => !changedByCaller(context, kept)),
    };
  },
);
