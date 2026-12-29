// How technical the page's words are (concept/chat.md#how-technical-it-talks). The session sets the
// person's own level for the whole page, and a part of the page can show the other version of its
// words without changing what the person picked.
import { atLeast, type Level, type Say, type Wording } from "@dipper/wording";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";

/** Outside a session, such as a page drawn alone in a test or story, words are plain. */
const LevelContext = createContext<Level>("plain");
export const LevelProvider = LevelContext.Provider;

/** The level the page is read at, for words worked out outside a component. */
export const useLevel = (): Level => useContext(LevelContext);

/** Says a screen's texts at the level the page is read at. */
export function useWording<M>(texts: Wording<M>): Say<M> {
  const voice = texts.at(useLevel());
  return (name, ...values) => voice.t(name, ...values);
}

/** Draws what only a technical reader needs, such as a file path. It must never hide a risk. */
export function TechnicalOnly({ children }: { readonly children: ReactNode }): ReactNode {
  return atLeast(useContext(LevelContext), "technical") ? children : null;
}

interface SwitchableWordingProps {
  /** Draws the part whose words switch, and places the button that switches them. */
  readonly children: (button: ReactNode) => ReactNode;
}

/** Lets someone read one part of a page in technical words, or in plain ones, while it is open. */
export function SwitchableWording({ children }: SwitchableWordingProps): ReactNode {
  const own = useContext(LevelContext);
  const [switched, setSwitched] = useState(false);
  const technical = atLeast(own, "technical");
  const other = technical ? "plain" : "technical";
  const button = (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="text-fg-2 hover:text-foreground"
      onClick={() => {
        setSwitched((now) => !now);
      }}
    >
      {technical === switched ? "Show technical details" : "Show plain words"}
    </Button>
  );
  return <LevelProvider value={switched ? other : own}>{children(button)}</LevelProvider>;
}
