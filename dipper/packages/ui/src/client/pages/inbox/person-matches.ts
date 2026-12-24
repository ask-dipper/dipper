import type { InboxPeople } from "@dipper/core/browser";

export type Coworker = InboxPeople["people"][number];

function spaced(word: string) {
  return word.replaceAll(/[._+\s-]+/gu, " ");
}

/** Rank before trimming the list. An exact @dev must win even if the workspace
 * has many Devons or someone already in the thread has a similar handle. */
function score({ handle, email }: Coworker, term: string) {
  const name = handle.slice(1);
  if (name === term || email === term) {
    return 0;
  }
  const words = spaced(name);
  const query = spaced(term);
  if (words === query) {
    return 0;
  }
  if (words.startsWith(query) || email.startsWith(term)) {
    return 1;
  }
  if (words.includes(query) || (term.includes("@") && email.includes(term))) {
    return 2;
  }
  return undefined;
}

export function matchingPeople(
  people: readonly Coworker[],
  query: string,
  preferred: readonly string[] = [],
): Coworker[] {
  const term = query.trim().toLowerCase().replace(/^@/u, "");
  const current = new Set(preferred);
  return people
    .flatMap((person) => {
      const rank = score(person, term);
      return rank === undefined ? [] : [{ person, rank, member: current.has(person.email) }];
    })
    .toSorted((a, b) => a.rank - b.rank || Number(b.member) - Number(a.member))
    .map(({ person }) => person);
}

/** A person already in the audience must never resolve to a near match. */
export function choicesFor(
  people: readonly Coworker[],
  selected: readonly string[],
  omit: readonly string[],
  query: string,
  me?: string,
): { matches: Coworker[]; empty: string } {
  const term = query.trim().toLowerCase().replace(/^@/u, "");
  const already =
    people.find((p) => p.handle === `@${term}` || p.email === term) ??
    people.find((person) => score(person, term) === 0);
  if (already && already.email === (me ?? omit[0])) {
    return { matches: [], empty: "That’s your account." };
  }
  if (already && selected.includes(already.email)) {
    return { matches: [], empty: `${already.handle} is already selected.` };
  }
  if (already && omit.includes(already.email)) {
    return { matches: [], empty: `${already.handle} is already included.` };
  }
  const excluded = new Set([...omit, ...selected]);
  const remaining = people.filter(({ email }) => !excluded.has(email));
  return { matches: matchingPeople(remaining, query), empty: "No other coworkers match." };
}

type Pasted = { emails: string[] } | { problem: string };

/** A clipboard list is all-or-nothing. Never guess a recipient from a prefix. */
export function pastedPeople(
  people: readonly Coworker[],
  words: string,
  omit: readonly string[],
): Pasted | undefined {
  const entries = words
    .trim()
    .split(/[,;\n\t]+|\s+(?=@|[^\s<>]+@)/u)
    .map((value) => value.trim())
    .filter(Boolean);
  if (entries.length < 2) {
    return undefined;
  }
  const addresses = new Map<string, string>();
  for (const { email, handle } of people) {
    addresses.set(email, email);
    addresses.set(handle, email);
  }
  const chosen = new Set<string>();
  for (const entry of entries) {
    const address = (/<([^<>]+)>$/u.exec(entry)?.[1] ?? entry).trim().toLowerCase();
    const email = addresses.get(address);
    if (email === undefined) {
      return { problem: `No one added. Check “${entry}” and paste the list again.` };
    }
    if (!omit.includes(email)) {
      chosen.add(email);
    }
  }
  return { emails: [...chosen] };
}
