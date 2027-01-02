// Who has a deck open now (concept/slides.md#comments-and-collaboration). Each open page says where
// it is every few seconds, and someone who stops is gone soon after. It is kept in this process's
// memory and nowhere else, so nothing records who looked at what.
import type { DeckVisitor } from "@dipper/contracts";
import { personKey } from "../access/person.ts";
import type { Context } from "../command.ts";

/** How long someone shows after their page last said so: three of its turns. */
const GONE_AFTER_MS = 15_000;

interface Visit extends DeckVisitor {
  readonly at: number;
}

const decks = new Map<string, Map<string, Visit>>();

/** Forgets everyone who has gone, and every deck with nobody left. */
function forgetGone(now: number): void {
  for (const [deck, visits] of decks) {
    for (const [person, { at }] of visits) {
      if (now - at > GONE_AFTER_MS) {
        visits.delete(person);
      }
    }
    if (visits.size === 0) {
      decks.delete(deck);
    }
  }
}

/** Says where the person is in the deck, and answers with everyone else who has it open. */
export function visitDeck(
  context: Pick<Context, "person" | "repoDir" | "now">,
  appId: string,
  where: Omit<DeckVisitor, "email">,
): DeckVisitor[] {
  const now = context.now().getTime();
  forgetGone(now);
  const deck = `${context.repoDir}\0${appId}`;
  const visits = decks.get(deck) ?? new Map<string, Visit>();
  const { email } = context.person;
  visits.set(personKey(email), { email, ...where, at: now });
  decks.set(deck, visits);
  return [...visits]
    .filter(([person]) => person !== personKey(email))
    .map(([, { at: _at, ...visitor }]) => visitor);
}
