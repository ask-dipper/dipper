// What the repo check says of the cube files Dipper can't read.
import { hasConflictMarkers } from "../parse.ts";
import type { FileReport } from "../repo/files.ts";

/** A broken file fails, since Cube can't run it either. */
export function cubeFileReports(
  unreadable: readonly {
    readonly file: string;
    readonly text: string;
    readonly problems: readonly string[];
    readonly broken: boolean;
  }[],
): FileReport[] {
  return unreadable.map(({ file, text, problems, broken }) => {
    const why = hasConflictMarkers(text)
      ? "It still has Git conflict markers. Resolve them in Git."
      : `Dipper can't read it: ${problems.join("; ")}`;
    return broken ? { file, problems: [why] } : { file, problems: [], warnings: [why] };
  });
}
