// The checks on the client repo's functions/ files (validate-repo.ts): each says what it does,
// defines run, and uses only functions that are there. Python itself checks a file when it is
// drafted (function.draft).
import type { FileReport } from "../repo/files.ts";
import { builtInFunctions, functionFile, workspaceFunctions } from "./library.ts";
import { describeSource, usesOf } from "./source.ts";

export async function validateFunctions(repoDir: string): Promise<FileReport[]> {
  const [own, shipped] = await Promise.all([workspaceFunctions(repoDir), builtInFunctions()]);
  const known = new Set([...own, ...shipped].map(({ name }) => name));
  return own.map(({ name, source }) => {
    const found = describeSource(source);
    const missing = usesOf(source).filter((each) => !known.has(each));
    return {
      file: functionFile(name),
      problems: [
        ...("problems" in found ? found.problems : []),
        ...missing.map((each) => `It uses ${each}, which isn't a function everyone here shares.`),
      ],
    };
  });
}
