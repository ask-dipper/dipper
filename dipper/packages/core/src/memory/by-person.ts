// What is kept for each person in each workspace, for the stores that keep it in memory.

interface Kept<T> {
  readonly workspace: string;
  readonly person: string;
  readonly value: T;
}

export function byPerson<T>(empty: () => T): {
  /** What is kept for the person, starting from nothing. */
  readonly of: (workspace: string, person: string) => T;
  readonly all: () => readonly Kept<T>[];
} {
  const people = new Map<string, Kept<T>>();
  return {
    of: (workspace, person) => {
      const key = `${workspace}:${person}`;
      const found = people.get(key) ?? { workspace, person, value: empty() };
      people.set(key, found);
      return found.value;
    },
    all: () => [...people.values()],
  };
}
