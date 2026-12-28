// What the parts of a shared chat read of it (concept/chat.md#shared-chats), and how they name the
// people in it.
import { isRoutineKey, type ChatPerson, type Sharing } from "@dipper/core/browser";
import { createContext, useContext } from "react";

const SharingContext = createContext<Sharing | undefined>(undefined);

export const SharingProvider = SharingContext.Provider;

/** The open chat's people and line. None for a chat that was never shared. */
export const useSharing = (): Sharing | undefined => useContext(SharingContext);

type Named = Pick<ChatPerson, "email" | "name">;

/** Someone's whole name, or their email when they have none. */
export function fullName({ email, name = "" }: Named): string {
  if (name.trim() !== "") {
    return name.trim();
  }
  return isRoutineKey(email) ? "A routine" : email;
}

const firstOf = (person: Named): string => fullName(person).split(/[\s@]/u)[0] ?? person.email;

/** Someone's first name, or their whole one where two people here share it. */
export function shortName(person: Named, among: readonly Named[]): string {
  const first = firstOf(person);
  const shared = among.some((each) => each.email !== person.email && firstOf(each) === first);
  return shared ? fullName(person) : first;
}

/** How the chat names someone in it: "You", or a short name. */
export function nameIn({ people, you }: Pick<Sharing, "people" | "you">, email: string): string {
  if (email === you) {
    return "You";
  }
  return shortName(people.find((each) => each.email === email) ?? { email }, people);
}

/** Whether someone else owns the conversation, so the person leaves it where its owner removes it. */
export const isGuest = ({ owner }: { readonly owner?: string | undefined }): boolean =>
  owner !== undefined;

/** Whether the chat is the reader's to run: their own, or that of a routine they look after. */
export const runsIt = ({ people, you, runs }: Pick<Sharing, "people" | "you" | "runs">): boolean =>
  runs === true || people.some(({ email, owner }) => owner === true && email === you);

/** A few names, then how many more: "Sam Lee, Priya Shah and 10 others". */
export function namesOf(people: readonly Named[], show = 3): string {
  const names = people.map(fullName);
  if (names.length < 2) {
    return names.join("");
  }
  const shown = names.length <= show ? names.slice(0, -1) : names.slice(0, show - 1);
  const rest = names.length - shown.length;
  return `${shown.join(", ")} and ${rest === 1 ? (names.at(-1) ?? "") : `${String(rest)} others`}`;
}

/** Those in the chat now, its owner first. */
export const peopleNow = ({ people }: Pick<Sharing, "people">): readonly ChatPerson[] =>
  people.filter(({ left }) => left !== true);

/** How many waiting messages show in a busy chat, beside the person's own. */
const LINE = 2;

/** The front of the line, and the person's own messages wherever they are in it. */
export const shownInLine = ({ queue, you }: Sharing): Sharing["queue"] =>
  queue.filter(({ by }, place) => place < LINE || by === you);

/** When Dipper gets to a waiting message. */
export function waitsFor(sharing: Sharing, place: number): string {
  if (place > 0) {
    return `Number ${String(place + 1)} in line`;
  }
  const { answering, you } = sharing;
  if (answering === undefined) {
    return "Next";
  }
  return `Next, after ${answering === you ? "your" : `${nameIn(sharing, answering)}’s`} turn`;
}
