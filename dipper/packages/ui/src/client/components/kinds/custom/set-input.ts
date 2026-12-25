// A filter change a custom component asks for (concept/custom-components.md#taking-part-in-the-app).
import { parseInput, type CustomComponent } from "@dipper/core/browser";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Value } from "typebox/value";
import type { Inputs } from "../../../api.ts";
import { usePage, type Page } from "../../../page.ts";
import { useCustomCards } from "./context.ts";

type Checked = { readonly value: unknown } | { readonly problem: string };

/** The value to set, or why the component may not set it. */
export function checkedInput(
  { app, weekStart }: Pick<Page, "app" | "weekStart">,
  component: Pick<CustomComponent, "sets">,
  name: string,
  value: unknown,
): Checked {
  const input = app.inputs?.[name];
  if (input === undefined || component.sets?.includes(name) !== true) {
    return { problem: `The card doesn't list ${name} under sets, so its code can't change it.` };
  }
  const parsed = parseInput(app, name, input, value, weekStart);
  return parsed.ok ? { value: parsed.value } : { problem: parsed.problem };
}

/** How long a press may take to reach the page after the message it caused. */
const PRESS_WAIT_MS = 200;
const PRESS_CHECK_MS = 20;
/** How long after a press or its release a change still follows from it, as browsers count it. */
const PRESS_MS = 5000;
/** The longest drag. The page can't see its end, and only has the frame's word for it. */
const HOLD_MS = 30_000;

/** What the page knows of the person's presses in one frame. */
export interface Presses {
  /** The frame says a press began. True when the browser agrees. */
  readonly start: () => Promise<boolean>;
  /** The frame says it ended. */
  readonly end: () => void;
  /** Whether the person has just pressed, dragged or typed in the frame. */
  readonly recent: () => Promise<boolean>;
}

async function soon(check: () => boolean): Promise<boolean> {
  const until = performance.now() + PRESS_WAIT_MS;
  while (!check() && performance.now() < until) {
    await new Promise((resolve) => {
      setTimeout(resolve, PRESS_CHECK_MS);
    });
  }
  return check();
}

/**
 * The page can't see what happens in the frame, but the browser says which frame has the keyboard,
 * and whether a person pressed or typed in the last 5 seconds. It counts from the start of a press,
 * so a longer drag counts from what the frame says, once the browser has confirmed its start.
 */
export function trackPresses(frame: () => HTMLIFrameElement | null): Presses {
  let ended = 0;
  let until = 0;
  const focused = (): boolean => {
    const own = frame();
    return own !== null && document.activeElement === own;
  };
  const confirmed = (): boolean => focused() && navigator.userActivation.isActive;
  return {
    start: async () => {
      const before = ended;
      const pressed = await soon(confirmed);
      if (pressed) {
        // The release can come while the browser still catches up.
        until = performance.now() + (ended === before ? HOLD_MS : PRESS_MS);
      }
      return pressed;
    },
    end: () => {
      ended += 1;
      until = Math.min(until, performance.now() + PRESS_MS);
    },
    recent: async () => soon(() => confirmed() || (focused() && performance.now() < until)),
  };
}

/** How long after one change the next still belongs to it, as each step of a slider's drag does. */
const BURST_MS = 400;

const NONE: Inputs = {};

/** Whether the page still has what was written. A cleared input is null, or gone. */
const holds = (now: unknown, written: unknown): boolean =>
  Value.Equal(now ?? null, written ?? null);

/**
 * Changes the page's inputs for a card. Each input's first change goes to the page at once. Those
 * that follow quickly are held until they pause, and then join it, so each pause in a drag, not each
 * step, runs the datasets again and adds a step to Back. `held` has the burst's values, and `newest` returns them
 * before the card has drawn again.
 */
export function useBurst(): {
  readonly held: Inputs;
  readonly newest: () => Inputs;
  readonly set: (name: string, value: unknown) => void;
} {
  const { change } = useCustomCards();
  const { inputs } = usePage();
  const burst = useRef<{ readonly written: Inputs; readonly newest: Inputs }>(undefined);
  const [held, setHeld] = useState<Inputs>();
  const onPause = useEffectEvent(() => {
    const { written, newest } = burst.current ?? { written: NONE, newest: NONE };
    for (const [name, value] of Object.entries(newest)) {
      // Nothing is left to write if the page has it, or if the person changed the input there since,
      // as Back does.
      if (!Value.Equal(written[name], value) && holds(inputs[name], written[name])) {
        change(name, value, { replace: true });
      }
    }
    burst.current = undefined;
    setHeld(undefined);
  });
  useEffect(() => {
    if (held === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => {
      onPause();
    }, BURST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [held]);
  const set = (name: string, value: unknown): void => {
    const { written, newest } = burst.current ?? { written: NONE, newest: NONE };
    const first = !Object.hasOwn(written, name);
    if (burst.current === undefined) {
      change(name, value);
    } else if (first) {
      change(name, value, { replace: true });
    }
    const next = { ...newest, [name]: value };
    burst.current = { written: first ? { ...written, [name]: value } : written, newest: next };
    setHeld(next);
  };
  return { held: held ?? NONE, newest: () => burst.current?.newest ?? NONE, set };
}
