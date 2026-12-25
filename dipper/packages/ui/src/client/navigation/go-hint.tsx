// The G hint: after G, a big G key, a plus, and an empty key wait in the middle of the screen, with
// the letters that count next and the page each goes to (concept/interface.md, "Search"). It
// takes no clicks and no focus, so it never gets in the way of typing, and it goes the moment
// the next key is pressed or the moment passes (keys.ts).
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { GO_MS, hintItems, pressedKeys, type Reach, type Waiting } from "./go-keys.ts";

/** A raised key: a lit top face over a deep bottom edge. */
const CAP =
  "inline-flex items-center justify-center border border-line-strong bg-linear-to-b from-card to-sunken font-sans font-semibold text-foreground";

interface BigKeyProps {
  /** Whether it was the last key pressed, which springs back up as the hint shows. */
  readonly last: boolean;
  readonly children: ReactNode;
}

function BigKey({ last, children }: BigKeyProps): ReactNode {
  const press = last ? "animate-go-press motion-reduce:animate-none" : "";
  return (
    <kbd className={`${CAP} ${press} size-16 rounded-card border-b-[7px] text-display shadow-pop`}>
      {children}
    </kbd>
  );
}

/** The key still to press: an empty key with a blinking caret. */
function EmptyKey(): ReactNode {
  return (
    <span className="inline-flex size-16 items-center justify-center rounded-card border-2 border-dashed border-line-strong">
      <span className="h-1/2 w-0.5 animate-go-caret rounded-full bg-brand motion-reduce:animate-none" />
    </span>
  );
}

function Plus(): ReactNode {
  return <span className="text-headline font-medium text-fg-3">+</span>;
}

interface GoHintProps {
  readonly waiting: Waiting;
  readonly reach: Reach;
}

export function GoHint({ waiting, reach }: GoHintProps): ReactNode {
  const pressed = pressedKeys(waiting);
  return (
    <div className="flex max-w-full animate-go-in flex-col items-center gap-5 rounded-card border bg-popover px-8 pt-7 pb-5 text-popover-foreground shadow-pop motion-reduce:animate-none">
      <p className="flex items-center gap-2.5" aria-label={`${pressed.join(" then ")} pressed`}>
        {pressed.map((key, at) => (
          <span key={key} className="flex items-center gap-2.5">
            <BigKey last={at === pressed.length - 1}>{key}</BigKey>
            <Plus />
          </span>
        ))}
        <EmptyKey />
      </p>
      <ul className="flex flex-wrap justify-center gap-x-5 gap-y-2">
        {hintItems(waiting, reach).map(({ key, name }) => (
          <li key={key} className="flex items-center gap-1.5 text-body text-fg-2">
            <kbd className={`${CAP} h-6 min-w-6 rounded-md border-b-[3px] px-1.5 text-caption`}>
              {key}
            </kbd>
            {name}
          </li>
        ))}
      </ul>
      {/* Runs out as the moment for the next letter passes. Still, it would say nothing. */}
      <div className="h-0.5 w-full overflow-hidden rounded-full bg-sunken motion-reduce:hidden">
        <div
          className="h-full w-full origin-left animate-go-drain bg-brand"
          style={{ animationDuration: `${String(GO_MS)}ms` }}
        />
      </div>
    </div>
  );
}

interface Shown {
  readonly waiting: Waiting;
  /** When it showed, so a second G starts the hint, and its bar, again. */
  readonly at: number;
}

/**
 * The hint to render once on the page, and the listener for what the keys wait for
 * (useGlobalKeys' onWaiting).
 */
export function useGoHint(
  reach: Reach,
): [ReactNode, (waiting: Waiting | undefined) => void, boolean] {
  const [shown, setShown] = useState<Shown>();
  const onWaiting = useCallback((waiting: Waiting | undefined) => {
    setShown((now) => (waiting === undefined ? undefined : { waiting, at: (now?.at ?? 0) + 1 }));
  }, []);
  // Only on the page while it shows, so the page's own status lines stay the only ones otherwise.
  const hint =
    shown === undefined ? null : (
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 top-[28vh] z-50 flex justify-center px-4"
      >
        <GoHint key={shown.at} waiting={shown.waiting} reach={reach} />
      </div>
    );
  return [hint, onWaiting, shown?.waiting === "gj"];
}

const ChatChord = createContext(false);
/** The chat waits to autofocus until G then J has either completed or expired. */
export const ChatChordProvider = ChatChord.Provider;
export const useChatChord = (): boolean => useContext(ChatChord);
