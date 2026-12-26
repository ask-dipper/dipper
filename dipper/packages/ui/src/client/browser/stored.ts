// Only this module touches browser storage and cookies. Each key describes what stays local.
export const KEPT = {
  "dipper.collapsed-cube-sections":
    "The sections folded away on this device, not the workspace order.",
  "dipper.open-folders":
    "The Apps page's folders left open on this device, not a change to the folders.",
  "dipper.mode": "Light, dark or system mode for this browser.",
  "dipper.accent": "Accent color for this browser.",
  "dipper.chat-width": "How wide the chat panel is drawn: layout a person drags, not a setting.",
  "dipper.chat-sidebar":
    "Whether the chat conversation sidebar is collapsed on this device, not a setting.",
  "dipper.chat-height": "The height a person drags the floating workbook chat to on this device.",
  "dipper.runs-range":
    "How far back the Data health timeline looks: a view a person leaves open, not a setting.",
  "dipper.bar":
    "Whether the local development strip is drawn, set by ?bar=off: a developer's view of their own machine, not a setting.",
  dipper_as:
    "The cookie naming the person picked in local development: who is viewing, not a setting.",
} as const;

/** A key the browser keeps a value under. */
export type KeptKey = keyof typeof KEPT;

/** The text stored under `key`. Null when there is none, or the browser blocks storage. */
export function readKept(key: KeptKey): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // A browser that blocks storage, such as a private window or a sandboxed frame.
    return null;
  }
}

/** Keeps `value` under `key` for the next visit. False when the browser blocks storage. */
export function writeKept(key: KeptKey, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Forgets the cookie `key`, as signing out forgets the person picked on this machine. */
export function forgetCookie(key: KeptKey): void {
  document.cookie = `${key}=; path=/; max-age=0`;
}

/** One stored choice: how to read it, and how to keep a new one. */
export interface StoredChoice<Choice extends string> {
  /** The stored choice. The fallback when nothing known is stored, or the browser blocks storage. */
  readonly read: () => Choice;
  /** Keeps the choice for the next visit. False when the browser blocks storage. */
  readonly write: (next: Choice) => boolean;
  /**
   * Hands `show` the stored choice now, and again when another tab changes it. Returns a function
   * that stops following.
   */
  readonly follow: (show: (choice: Choice) => void) => () => void;
}

/** The choice stored under `key`, which is one of `known` or else `fallback`. */
export function storedChoice<Choice extends string>(
  key: KeptKey,
  known: readonly Choice[],
  fallback: Choice,
): StoredChoice<Choice> {
  const read = (): Choice => {
    const value = readKept(key);
    return known.find((choice) => choice === value) ?? fallback;
  };
  return {
    read,
    write: (next) => writeKept(key, next),
    follow: (show) => {
      const followTabs = (event: StorageEvent): void => {
        // A null key means the other tab cleared the storage.
        if (event.key === key || event.key === null) {
          show(read());
        }
      };
      show(read());
      window.addEventListener("storage", followTabs);
      return () => {
        window.removeEventListener("storage", followTabs);
      };
    },
  };
}
