// Light, dark, or system mode (concept/interface.md, "Avatar menu"). Each person picks one per
// browser. Dark mode is the `dark` class on <html>, which styles.css reads. index.html sets the
// class before the first paint, so a page never flashes the wrong mode while this module loads.
import { showTabIcon } from "../brand/tab-icon.ts";
import { store } from "../data/store.ts";
import { storedChoice, type KeptKey } from "../browser/stored.ts";

/** A person's choice. System follows the computer's setting, and changes with it. */
export type Mode = "light" | "dark" | "system";

/** The choices, in the order menus list them. */
export const MODES: readonly Mode[] = ["light", "dark", "system"];

/** Where the browser keeps the choice. The script in index.html reads the same key. */
const MODE_KEY = "dipper.mode" satisfies KeptKey;

const SYSTEM_DARK = "(prefers-color-scheme: dark)";

const mode = store<Mode>("system");
const dark = store(false);

/** Keeps the browser chrome color in sync with the active surface token for installed PWAs. */
function syncThemeColor(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta === null) {
    return;
  }
  const color = getComputedStyle(document.documentElement).getPropertyValue("--theme-card").trim();
  if (color !== "") {
    meta.content = color;
  }
}

/** Shows light or dark, and tells the components that draw differently in each. */
function show(next: boolean): void {
  document.documentElement.classList.toggle("dark", next);
  syncThemeColor();
  if (dark.get() !== next) {
    showTabIcon();
  }
  dark.set(next);
}

const systemIsDark = (): boolean => window.matchMedia(SYSTEM_DARK).matches;

function choose(next: Mode): void {
  show(next === "dark" || (next === "system" && systemIsDark()));
  mode.set(next);
}

/** Anything but a stored "light" or "dark" means System, the default. */
const stored = storedChoice(MODE_KEY, MODES, "system");

/**
 * Sets this browser's mode, and keeps it for the next visit. In a browser that blocks storage,
 * the choice lasts until the page closes.
 */
export function setMode(next: Mode): void {
  stored.write(next);
  choose(next);
}

/**
 * Shows the stored choice, then follows the computer's setting while the choice is System, and a
 * choice made in another tab. Returns a function that stops following.
 */
export function startMode(): () => void {
  const system = window.matchMedia(SYSTEM_DARK);
  const followSystem = (): void => {
    choose(mode.get());
  };
  const stopTabs = stored.follow(choose);
  showTabIcon();
  system.addEventListener("change", followSystem);
  return () => {
    system.removeEventListener("change", followSystem);
    stopTabs();
  };
}

/**
 * Shows the mode of the chat app a view is drawn in (concept/themes.md, "Inside chat apps"), or
 * the computer's until the host says. A view stores no choice of its own.
 */
export function showHostMode(theme: "light" | "dark" | undefined): void {
  show(theme === undefined ? systemIsDark() : theme === "dark");
}

/** The person's choice and a function that changes it, for the avatar menu and Appearance. */
export function useMode(): [Mode, (mode: Mode) => void] {
  return [mode.use(), setMode];
}

/** Whether the page shows dark mode now, for values CSS can't pick, such as theme.get's colors. */
export const useDark = dark.use;
