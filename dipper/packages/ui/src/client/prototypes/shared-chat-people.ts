// PROTOTYPE for issue 1169, never shipped: Acme's fifty made-up people and their teams, with two
// Sams, so a first name isn't enough to tell people apart.

export type PersonId = string;

export interface Person {
  readonly id: PersonId;
  readonly name: string;
  readonly email: string;
  readonly team: string;
  readonly role: string;
  /** Whether a turn of theirs can query margin. */
  readonly margin: boolean;
  /** Whether a turn of theirs can ask for a change. */
  readonly edits: boolean;
}

export const OWNER = "maya";

/** Each team's people. The first of a team edits, and the rest view. */
const ROSTER: Readonly<Record<string, readonly string[]>> = {
  Finance: ["Maya Chen", "Leo Park", "Grace Kim", "Omar Haddad", "Ines Costa", "Paul Weber"],
  Marketing: [
    "Priya Shah",
    "Sam Lee",
    "Nora Quinn",
    "Diego Ramos",
    "Hannah Fox",
    "Theo Marsh",
    "Aisha Bello",
    "Ben Ortiz",
    "Chloe Martin",
    "Ravi Patel",
    "Lucy Hale",
    "Marcus Reed",
  ],
  Operations: [
    "Sam Rivera",
    "Kenji Mori",
    "Alice Wong",
    "Victor Lima",
    "Elena Petrov",
    "Jonah Katz",
    "Fatima Noor",
    "Greg Olsen",
    "Mia Rossi",
    "Tom Becker",
    "Yara Aziz",
  ],
  Support: [
    "Dana Cole",
    "Eli Stone",
    "Rosa Vega",
    "Liam Byrne",
    "Zoe Adler",
    "Noah Grant",
    "Amara Obi",
    "Felix Braun",
    "Isla Murray",
    "Caleb Young",
    "Tara Singh",
  ],
  Wholesale: [
    "June Porter",
    "Andre Silva",
    "Kate Doyle",
    "Hugo Laurent",
    "Maria Santos",
    "Owen Price",
    "Bella Conti",
    "Nate Fisher",
    "Vera Novak",
    "Ian Scott",
  ],
};

export const TEAMS: readonly string[] = Object.keys(ROSTER);

const TAKEN = new Set<string>();

/** The first name, or the first name and last for someone who shares it. */
function idFor(name: string): string {
  const [first = "", last = ""] = name.toLowerCase().split(" ");
  const id = TAKEN.has(first) ? `${first}.${last}` : first;
  TAKEN.add(id);
  return id;
}

export const EVERYONE: readonly Person[] = Object.entries(ROSTER)
  .flatMap(([team, names]) =>
    names.map((name, place): Person => {
      const id = idFor(name);
      return {
        id,
        name,
        email: `${id}@acme.com`,
        team,
        role: place === 0 ? "Editor" : "Viewer",
        margin: team === "Finance",
        edits: place === 0,
      };
    }),
  )
  .toSorted((a, b) => a.name.localeCompare(b.name));

const BY_ID = new Map(EVERYONE.map((each) => [each.id, each]));

export function personOf(id: PersonId): Person {
  const found = BY_ID.get(id);
  if (found === undefined) {
    throw new RangeError(`No one at Acme is ${id}.`);
  }
  return found;
}

const firstOf = (id: PersonId): string => personOf(id).name.split(" ")[0] ?? "";

/** Someone's first name, with the last initial where two people at Acme share it. */
export function firstName(id: PersonId): string {
  const [first = "", last = ""] = personOf(id).name.split(" ");
  const shared = EVERYONE.some((other) => other.id !== id && firstOf(other.id) === first);
  return shared ? `${first} ${last.slice(0, 1)}.` : first;
}

export const inTeam = (team: string): readonly PersonId[] =>
  EVERYONE.filter((each) => each.team === team).map(({ id }) => id);

/** The people whose name, email or team has every word typed. */
export function findPeople(words: string, among: readonly PersonId[]): readonly PersonId[] {
  const parts = words.toLowerCase().split(/\s+/u).filter(Boolean);
  return among.filter((id) => {
    const { name, email, team } = personOf(id);
    const text = `${name} ${email} ${team}`.toLowerCase();
    return parts.every((part) => text.includes(part));
  });
}

/** A few names, then how many more: "Sam Lee, Priya Shah and 10 others". */
export function namesOf(people: readonly PersonId[], show = 3): string {
  const names = people.map((id) => personOf(id).name);
  if (names.length <= show) {
    return names.length < 2
      ? names.join("")
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  }
  const rest = names.length - (show - 1);
  return `${names.slice(0, show - 1).join(", ")} and ${String(rest)} others`;
}
