// The chat panel's way to a full page and back (concept/chat.md). Expanded, it fills the page at
// once and is uncovered from its docked edge leftward, so it grows out of where it was without its
// conversation being laid out again on every frame. Docking covers it back to that edge, and then
// it docks. Closed as a full page, it leaves to the right, as it does docked (slide.tsx). With
// reduced motion on, each happens at once. Going to another page docks it, so the page is in view.
// A conversation the person docked by hand stays docked when work that takes the page offers one.
import { animate, usePresence } from "motion/react";
import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { EASE, MOVE_MS, useReducedMotion } from "../motion.ts";
import { usePathname } from "../navigation/location.tsx";
import { usePanelAsks } from "./panel-size.ts";

const MOVE = { type: "tween", duration: MOVE_MS / 1000, ease: EASE } as const;

/** The panel with this much of its left covered, as a CSS length. */
const covered = (left: string): string => `inset(0px 0px 0px ${left})`;
const WHOLE = covered("0px");

/** Covers the panel's left as far as `left`, from as much as is covered now. Resolves once there. */
async function cover(element: HTMLElement | null, left: string): Promise<void> {
  if (element === null) {
    return;
  }
  if (element.style.clipPath === "") {
    element.style.clipPath = WHOLE;
  }
  await animate(element, { clipPath: covered(left) }, MOVE);
}

/**
 * Closed as a full page, the panel leaves to the right, and the page keeps it until it has gone.
 * Docked, or with reduced motion on (`moves` false), it goes with its strip of the page.
 */
function useLeaving(panel: RefObject<HTMLElement | null>, moves: boolean): void {
  const [staying, gone] = usePresence();
  const leave = useEffectEvent(() => {
    void (moves ? cover(panel.current, "100%") : Promise.resolve()).then(() => gone?.());
  });
  useLayoutEffect(() => {
    if (!staying) {
      leave();
    }
  }, [staying]);
}

/**
 * While the panel fills the page, the page under it holds still (styles.css): the panel's own
 * conversation is the one thing that scrolls, and the top bar can't be pulled off the window's top.
 */
export function useStillPage(expanded: boolean): void {
  useLayoutEffect(() => {
    if (!expanded) {
      return undefined;
    }
    const root = document.documentElement;
    root.setAttribute("data-chat-page", "");
    return () => {
      root.removeAttribute("data-chat-page");
    };
  }, [expanded]);
}

/** A conversation the person docked by hand. A new chat has no ID until its first message. */
interface Docked {
  readonly conversation: string | undefined;
}

/**
 * Remembers the conversation the person docked by hand, which turns down a full page offered
 * later (panel-size.ts). Another conversation takes the offer.
 */
function useDeclined(conversation: string | undefined): {
  readonly declined: () => boolean;
  readonly decline: () => void;
} {
  const docked = useRef<Docked>(undefined);
  const shown = useRef(conversation);
  useLayoutEffect(() => {
    // A new chat gets its ID with its first message, and is the same conversation.
    if (shown.current === undefined && docked.current?.conversation === undefined) {
      docked.current = docked.current && { conversation };
    }
    shown.current = conversation;
  }, [conversation]);
  return {
    declined: () => docked.current !== undefined && docked.current.conversation === conversation,
    decline: () => {
      docked.current = { conversation };
    },
  };
}

/**
 * The panel's turns from one size to the other, by the person and as asked from outside. Returns
 * the person's own turn, with the button or the keys: docking it turns down later offers.
 */
function useTurns(
  conversation: string | undefined,
  wanted: RefObject<boolean>,
  toggle: () => void,
): () => void {
  const { declined, decline } = useDeclined(conversation);
  const byHand = (): void => {
    if (wanted.current) {
      decline();
    }
    toggle();
  };
  // New app asks for a full page, a page the agent opens asks for the docked panel, and G then J
  // then E asks for the other one. A skill that builds something and a wide answer offer a full page.
  usePanelAsks((ask) => {
    if (ask === "toggle") {
      byHand();
      return;
    }
    const turns =
      ask === "offer" ? !wanted.current && !declined() : (ask === "full") !== wanted.current;
    if (turns) {
      toggle();
    }
  });
  return byHand;
}

interface Expand {
  /** Whether the panel fills the page, which it still does while it docks. */
  readonly expanded: boolean;
  /** Expands the docked panel, and docks the expanded one. */
  readonly toggle: () => void;
}

/** `conversation` is the one the panel shows, which a person docks by hand for good. */
export function useExpand(
  panel: RefObject<HTMLElement | null>,
  conversation: string | undefined,
): Expand {
  const [expanded, setExpanded] = useState(false);
  const still = useReducedMotion();
  /** Whether the panel is asked to fill the page, which changes before `expanded` when it docks. */
  const wanted = useRef(false);
  /** How far the docked panel's left edge was from the page's, in pixels. */
  const edge = useRef(0);
  /** False where there is nothing to move across: with reduced motion on, or no docked edge. */
  const moves = (): boolean => !still && edge.current > 0;
  useLeaving(panel, expanded && !still);

  /** Uncovers the whole panel, from as much as is covered now. */
  const uncover = (): void => {
    void cover(panel.current, "0px");
  };

  /** A full page starts covered as far as its docked edge. A docked panel has nothing over it. */
  const turned = useEffectEvent(() => {
    panel.current?.style.removeProperty("clip-path");
    if (expanded && moves()) {
      panel.current?.style.setProperty("clip-path", covered(`${String(edge.current)}px`));
      uncover();
    }
  });

  // Before the first paint as a full page, so it never shows whole ahead of its move.
  useLayoutEffect(() => {
    turned();
  }, [expanded]);

  const dock = (): void => {
    const done = (): void => {
      if (!wanted.current) {
        setExpanded(false);
      }
    };
    if (moves()) {
      void cover(panel.current, `${String(edge.current)}px`).then(done);
    } else {
      done();
    }
  };

  const toggle = (): void => {
    wanted.current = !wanted.current;
    if (!wanted.current) {
      dock();
    } else if (expanded) {
      // Asked for again while it docks: it turns back from where it has got to.
      uncover();
    } else {
      edge.current = panel.current?.getBoundingClientRect().left ?? 0;
      setExpanded(true);
    }
  };

  const byHand = useTurns(conversation, wanted, toggle);

  useDockOnLeave(() => {
    if (wanted.current) {
      toggle();
    }
  });

  return { expanded, toggle: byHand };
}

/** Docks a full page when the person goes to another page, so that page is in view beside it. */
function useDockOnLeave(dock: () => void): void {
  const pathname = usePathname();
  const shown = useRef(pathname);
  const left = useEffectEvent(dock);
  useLayoutEffect(() => {
    if (shown.current !== pathname) {
      shown.current = pathname;
      left();
    }
  }, [pathname]);
}
