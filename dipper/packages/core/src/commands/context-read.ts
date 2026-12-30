// All public document reads go through this boundary. Get a fresh account, check each source
// independently, then mask every field before a caller can match, excerpt, count or compare it.
import { Value } from "typebox/value";
import { hasRole } from "../access/access.ts";
import { currentAccount, type CurrentAccount } from "../access/subjects.ts";
import { ContextDocument } from "../chat/context-documents.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { SubjectKind } from "../repo/subject.ts";
import { maskFor } from "../surface.ts";
import { contextFiles } from "./context-files.ts";
import type { Search } from "./context-page.ts";
import { eventRecords, noteRecords, type ReadOptions } from "./context-records.ts";
import { checkedInTime } from "./note-corrections.ts";
import { subjectsFor, type SubjectResolver } from "./subjects.ts";

const KINDS = ["note", "event", "term", "instruction"] as const;
type Kind = (typeof KINDS)[number];
const WHO: Record<Kind, string> = {
  note: "Notes",
  event: "Events",
  instruction: "Automatic instructions",
  term: "Terms",
};
const checks = {
  member: "metrics",
  app: "apps",
  analysis: "apps",
  source: "sources",
  event: "events",
  workspace: "people",
  person: "people",
  group: "people",
} as const satisfies Record<SubjectKind, string>;

const TIMEOUT = 2000;

/** Check *every* subject directory up front, whether or not any hidden notes depend on it.
 * Failure of one can't prevent reading a workspace-wide note or reveal a restricted subject. */
async function resolver(
  account: CurrentAccount,
  unavailable: ReadOptions["unavailable"],
): Promise<SubjectResolver> {
  const directory = subjectsFor(account);
  const failed = new Set<string>();
  const owners = ["member", "app", "source", "person", "event"] as const;
  await Promise.all(
    owners.map(async (kind) => {
      try {
        await checkedInTime(directory.preload(kind), TIMEOUT);
      } catch {
        failed.add(checks[kind]);
        unavailable(
          `Dipper couldn't check ${checks[kind]}. Documents that depend on them may be missing.`,
        );
      }
    }),
  );
  return async (lookup) => {
    if (failed.has(checks[lookup.kind])) {
      throw new CommandError("upstream", "Dipper can't check this subject now.");
    }
    return directory.resolve(lookup);
  };
}

export function missingDocument(): CommandError {
  return new CommandError("not_found", "No accessible document has that ID and revision.");
}

type Request = Pick<Search, "type" | "knownAt" | "from" | "to" | "since" | "until"> & {
  readonly id?: string;
  readonly history?: boolean;
  readonly changes?: boolean;
  readonly always?: boolean;
  readonly opening?: boolean;
};

function sourcesFor(
  { type, id, knownAt }: Request,
  unavailable: ReadOptions["unavailable"],
): Kind[] {
  const kinds = KINDS.filter(
    (kind) =>
      (type === undefined || type === kind) && (id === undefined || id.startsWith(`${kind}:`)),
  );
  if (!kinds.length) {
    throw missingDocument();
  }
  if (knownAt === undefined) {
    return kinds;
  }
  // Only notes have an as-of contract. A repository commit time and an event day aren't one.
  const missing = kinds.filter((kind) => kind !== "note").map((kind) => WHO[kind]);
  if (missing.length) {
    unavailable(
      `An earlier reading isn't available for ${missing.join(", ")}. Only notes support knownAt.`,
    );
  }
  return kinds.filter((kind) => kind === "note");
}

async function read(kind: Kind, context: Context, options: ReadOptions) {
  switch (kind) {
    case "event":
      return eventRecords(context, options);
    case "instruction":
    case "term":
      return contextFiles(context, kind, options);
    case "note":
      return noteRecords(context, options);
  }
}

async function available(kind: Kind, context: Context, options: ReadOptions, opening: boolean) {
  if (kind === "note" && context.signsIn !== true) {
    options.unavailable("Notes need sign-in.");
    return [];
  }
  const problems = new Set<string>();
  try {
    const records = await checkedInTime(
      read(kind, context, { ...options, unavailable: (message) => problems.add(message) }),
      TIMEOUT,
    );
    for (const problem of problems) {
      options.unavailable(problem);
    }
    return records;
  } catch {
    if (opening) {
      throw new CommandError("upstream", "Dipper can't open this source right now. Try again.");
    }
    options.unavailable(`${WHO[kind]} can't be read right now.`);
    return [];
  }
}

// Keep every predecessor for Changes. Stores never receive text, names or page limits.
function selection({ id, knownAt, history, from, to, since, until }: Request) {
  const bounded = history !== true && (from ?? to ?? since ?? until) !== undefined;
  return {
    ...(id !== undefined && { id }),
    ...(knownAt !== undefined && { knownAt }),
    ...(bounded && { window: { from, to, since, until } }),
    history: history === true,
  };
}

export async function documentsFor(
  context: Context,
  request: Request,
): Promise<{ documents: ContextDocument[]; unavailable: string[] }> {
  const account = await currentAccount(context);
  const { viewer } = account;
  if (request.changes === true && !viewer.person.admin && !hasRole(viewer.person, "developer")) {
    throw new CommandError("forbidden", "Only admins and developers may read workspace changes.");
  }
  const reasons = new Set<string>();
  const unavailable = (message: string) => {
    reasons.add(message);
  };
  const kinds = sourcesFor(request, unavailable).filter(
    (kind) => request.always !== true || kind !== "instruction",
  );
  const needsSubjects = kinds.some((kind) => kind === "note" || kind === "instruction");
  const [mask, resolve] = await Promise.all([
    maskFor(viewer),
    needsSubjects && request.always !== true
      ? resolver(account, unavailable)
      : subjectsFor(account).resolve,
  ]);
  const options: ReadOptions = {
    ...selection(request),
    resolve,
    unavailable,
    ...(request.always === true && { always: true }),
  };
  const batches = await Promise.all(
    kinds.map(async (kind) => available(kind, viewer, options, request.opening === true)),
  );
  const documents = batches.flat().map((doc) => {
    const result = mask(doc);
    if (!Value.Check(ContextDocument, result)) {
      throw new Error("Invalid context document.");
    }
    return result;
  });
  return { documents, unavailable: [...reasons].toSorted() };
}
