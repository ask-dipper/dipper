// Turns terms.yml into one Markdown file for each term, each under the id it had. It only plans:
// commands/context-upgrade.ts writes.
import { repoText } from "../repo/files.ts";
import type { UpgradePlan } from "../repo/upgrade-plan.ts";
import { printTerm } from "./edit.ts";
import { checkTerm, checkTerms, OLD_TERMS_FILE, sharedNames, termFile } from "./file.ts";
import { oldTerms, type OldTerm } from "./old-file.ts";

export async function planTermUpgrade(repoDir: string): Promise<UpgradePlan> {
  const before = await repoText(repoDir, OLD_TERMS_FILE);
  if (before === undefined) {
    return { files: [], changes: [], problems: [] };
  }
  const old = oldTerms(before);
  if ("problems" in old) {
    return {
      files: [],
      changes: [],
      problems: [{ file: OLD_TERMS_FILE, problem: old.problems.join(" ") }],
    };
  }
  const written = await Promise.all(old.value.map(async (each) => planTerm(repoDir, each)));
  // A term file that is there already and a term still to convert can't share a name either.
  const ids = new Set(old.value.map(({ term }) => term.id));
  const beside = (await checkTerms(repoDir)).terms.filter(({ id }) => !ids.has(id));
  const shared = sharedNames([...beside, ...old.value.map(({ term }) => term)], ids);
  return {
    files: written.map(({ change }) => ({
      kind: "term",
      from: OLD_TERMS_FILE,
      to: change.file,
      derivedTitle: false,
    })),
    // The old file goes last, so an upgrade that stops partway still has every term in it.
    changes: [
      ...written.map(({ change }) => change),
      { file: OLD_TERMS_FILE, before, text: undefined },
    ],
    problems: [
      ...written.flatMap(({ problems }) => problems),
      ...shared.map((problem) => ({ file: OLD_TERMS_FILE, problem })),
    ],
  };
}

async function planTerm(repoDir: string, { term, comment }: OldTerm) {
  const text = printTerm(undefined, term, comment);
  const checked = checkTerm(term.id, text);
  if ("problems" in checked) {
    const problem = `The term ${term.id} can't be converted: ${checked.problems.join(" ")}`;
    return {
      change: { file: termFile(term.id), before: undefined, text },
      problems: [{ file: OLD_TERMS_FILE, problem }],
    };
  }
  const file = termFile(term.id);
  const before = await repoText(repoDir, file);
  const taken = before !== undefined && before !== text;
  return {
    change: { file, before, text },
    problems: taken
      ? [
          {
            file,
            problem: `This file already says something else than the term ${term.id} in ${OLD_TERMS_FILE}. Keep one of them.`,
          },
        ]
      : [],
  };
}
