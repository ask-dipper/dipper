// A filter change a custom component asks for (concept/custom-components.md#taking-part-in-the-app).
import { parseInput, type CustomComponent } from "@dipper/core/browser";
import type { Page } from "../page.ts";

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

/**
 * Whether the person has pressed or typed in the frame. The page can't see what happens in it, but
 * the browser says which frame has the keyboard, and whether a person has just pressed or typed.
 */
export function createPressed(frame: () => HTMLIFrameElement | null): () => Promise<boolean> {
  let pressed = false;
  const now = (): boolean => {
    const own = frame();
    pressed ||= own !== null && document.activeElement === own && navigator.userActivation.isActive;
    return pressed;
  };
  return async () => {
    const until = performance.now() + PRESS_WAIT_MS;
    while (!now() && performance.now() < until) {
      await new Promise((resolve) => {
        setTimeout(resolve, PRESS_CHECK_MS);
      });
    }
    return pressed;
  };
}
