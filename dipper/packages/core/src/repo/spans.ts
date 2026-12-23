// The first and last commits of the files under a folder of the client repo, kept between calls
// so that listing apps or hubs reads only the commits made since the last list, and none when
// there are none. Each server keeps its own, which a restart empties.
import { commitSpans, isAncestor, revParseAtRoot, type CommitSpan } from "./git.ts";

export type Spans = ReadonlyMap<string, CommitSpan>;

/** The spans as last read, and the commit HEAD named when they were. */
interface Kept {
  readonly head: string;
  readonly spans: Spans;
}

/** By client repo and folder. Small: one entry for apps and one for hubs in each client repo. */
const kept = new Map<string, Kept>();
const pending = new Map<string, { head: string; walk: Promise<Spans> }>();

/**
 * The first and last commits of every committed file under the path, as commitSpans reads them,
 * reading the history only since the last call. None outside a repo root or before its first commit.
 */
export async function keptSpans(repoDir: string, path: "apps" | "hubs"): Promise<Spans> {
  // Check the root and HEAD in one process on every call. --revs-only prints no revision
  // when the repo has no commits yet.
  const [head] = (await revParseAtRoot(repoDir, ["--revs-only", "HEAD"])) ?? [];
  if (head === undefined) {
    return new Map();
  }
  const key = JSON.stringify([repoDir, path]);
  const before = kept.get(key);
  if (before?.head === head) {
    return before.spans;
  }
  const running = pending.get(key);
  if (running?.head === head) {
    return running.walk;
  }
  const started = { head, walk: read(repoDir, path, head, before) };
  pending.set(key, started);
  try {
    const spans = await started.walk;
    if (pending.get(key) === started) {
      kept.set(key, { head, spans });
    }
    return spans;
  } finally {
    if (pending.get(key) === started) {
      pending.delete(key);
    }
  }
}

/** The spans at HEAD, adding the new commits to the ones kept where HEAD follows on from them. */
async function read(
  repoDir: string,
  path: string,
  head: string,
  before: Kept | undefined,
): Promise<Spans> {
  if (before === undefined || !(await isAncestor(repoDir, before.head, head))) {
    return commitSpans(repoDir, path, head);
  }
  const added = await commitSpans(repoDir, path, `${before.head}..${head}`);
  const spans = new Map(before.spans);
  for (const [file, span] of added) {
    // A file's first commit stays where it was. Its last is now one of the new ones.
    spans.set(file, { ...span, since: before.spans.get(file)?.since ?? span.since });
  }
  return spans;
}
