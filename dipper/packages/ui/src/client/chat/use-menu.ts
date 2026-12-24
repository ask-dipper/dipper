// The keys of a menu that opens over the ask box as the person types: the arrows move, Enter or
// Tab picks the option they are on, and Escape closes it until the words change. A menu can give
// Tab its own pick, as the / menu does to put a skill in the box without running it.
import { useState } from "react";

/** Takes a key. False when the key isn't the menu's. */
export type Key = (event: KeyboardEvent) => boolean;

export interface Menu {
  readonly open: boolean;
  /** The option the arrow keys are on. -1 for none. */
  readonly active: number;
  readonly key: Key;
}

interface MenuParts<T> {
  /** Names what the menu is open for. "" while it has nothing to offer. */
  readonly id: string;
  readonly options: readonly T[];
  readonly onPick: (option: T) => void;
  /** The option Enter picks before an arrow key moves. Left out, none. */
  readonly first?: number;
  /** What Tab does with the option. Left out, what Enter does. */
  readonly onTab?: (option: T) => void;
}

export function useMenu<T>(parts: MenuParts<T>): Menu {
  const { id, options, onPick, first = -1, onTab = onPick } = parts;
  const [at, setAt] = useState({ id: "", index: -1 });
  const [closed, setClosed] = useState("");
  // Once the words a menu was closed for are gone, the same words open it again.
  if (id === "" && closed !== "") {
    setClosed("");
  }
  const open = id !== "" && id !== closed && options.length > 0;
  // What is typed after the menu opens can leave it fewer options.
  const active = Math.min(at.id === id ? at.index : first, options.length - 1);
  const key: Key = (event) => {
    if (!open) {
      return false;
    }
    const count = options.length;
    const picked = options[active];
    switch (event.key) {
      case "ArrowDown":
        setAt({ id, index: (active + 1) % count });
        return true;
      case "ArrowUp":
        setAt({ id, index: (active <= 0 ? count : active) - 1 });
        return true;
      case "Escape":
        setClosed(id);
        return true;
      case "Enter":
      case "Tab":
        if (picked !== undefined) {
          (event.key === "Tab" ? onTab : onPick)(picked);
        }
        return picked !== undefined;
      default:
        return false;
    }
  };
  return { open, active: open ? active : -1, key };
}
