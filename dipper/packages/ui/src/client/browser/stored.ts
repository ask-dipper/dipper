// What each browser keeps. Only this module touches the browser's storage and cookies, and only
// under a key KEPT lists. Every key names the command that makes the same change, or explains why
// none does (../../kept.test.ts).

/** How a kept value is changed without the page: by a command, or not at all, for a reason. */
type Parity = { readonly command: string } | { readonly exempt: string };

/**
 * Every key the browser keeps a value under. A setting a person picks names the command that
 * picks it too, so the agent and the CLI can make the change the page makes. A key with no
 * command says why it needs none.
 */
export const KEPT = {
  "dipper.pi-model": {
    exempt: "The developer's personal Pi subscription on this Mac, not a workspace setting.",
  },
  "dipper.collapsed-cube-sections": {
    exempt: "The sections folded away on this device, not the workspace order.",
  },
  "dipper.open-folders": {
    exempt: "The Apps page's folders left open on this device, not a change to the folders.",
  },
  "dipper.mode": { command: "view.set" },
  "dipper.accent": { command: "view.set" },
  "dipper.chat-width": {
    exempt: "How wide the chat panel is drawn: layout a person drags, not a setting.",
  },
  "dipper.chat-height": {
    exempt: "The height a person drags the floating workbook chat to on this device.",
  },
  "dipper.runs-range": {
    exempt:
      "How far back the Data health timeline looks: a view a person leaves open, not a setting.",
  },
  "dipper.bar": {
    exempt:
      "Whether the local development strip is drawn, set by ?bar=off: a developer's view of their own machine, not a setting.",
  },
  dipper_as: {
    exempt:
      "The cookie naming the person picked in local development: who is viewing, not a setting.",
  },
} as const satisfies Record<string, Parity>;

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
