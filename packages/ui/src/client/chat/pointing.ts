// Which component of the open app is pointed at now (concept/chat.md): the page scrolls to it and
// highlights it for a few seconds, the words that refer to it light up in the chat for as long,
// and components named while one is held wait their turn.
import { store } from "../data/store.ts";
import { isReduced } from "../motion.ts";

/** How long a component stays highlighted, with the words that refer to it. */
export const HOLD_MS = 3_000;

/** A component to point at, and the words in the chat that refer to it, when some do. */
export interface Pointing {
  /** The component's ID. */
  readonly id: string;
  /** What names the words among the chat's (point.tsx). */
  readonly words?: string | undefined;
}

interface Held extends Pointing {
  readonly element: Element;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** The component highlighted now, with the timer that ends its turn, and the ones waiting. */
let held: Held | undefined;
let waiting: Pointing[] = [];

const lit = store<string | undefined>(undefined);

/** What names the words lit now. */
export const useLitWords = lit.use;

/** The component on the page, outside the chat. A component in a chat isn't one. */
export const onPage = (id: string): Element | undefined =>
  [...document.querySelectorAll(`[data-app] [data-component='${CSS.escape(id)}']`)].find(
    (found) => found.closest("aside") === null,
  );

function release(): void {
  if (held !== undefined) {
    clearTimeout(held.timer);
    held.element.removeAttribute("data-pointed");
    held = undefined;
  }
}

/** Ends the turn of the component held, and gives the next one on the page its turn. */
function next(): void {
  release();
  let found: { readonly pointing: Pointing; readonly element: Element } | undefined;
  while (found === undefined && waiting.length > 0) {
    const [pointing, ...rest] = waiting;
    waiting = rest;
    const element = pointing === undefined ? undefined : onPage(pointing.id);
    found = pointing === undefined || element === undefined ? undefined : { pointing, element };
  }
  if (found !== undefined) {
    const { pointing, element } = found;
    element.scrollIntoView({ behavior: isReduced() ? "auto" : "smooth", block: "center" });
    element.setAttribute("data-pointed", "");
    held = { ...pointing, element, timer: setTimeout(next, HOLD_MS) };
  }
  lit.set(held?.words);
}

/** Points at a component once the ones before it have had their turns. */
export function pointInTurn(pointing: Pointing): void {
  waiting = [...waiting, pointing];
  if (held === undefined) {
    next();
  }
}

/** Points at a component now, in place of the one held and the ones waiting. */
export function pointNow(pointing: Pointing): void {
  waiting = [pointing];
  next();
}

/** Ends the highlight, and drops the components waiting. */
export function stopPointing(): void {
  waiting = [];
  next();
}
