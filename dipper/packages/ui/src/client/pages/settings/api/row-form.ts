// The form that opens under a row: whether it is open, the button that has the focus again once it
// closes, and what the last save had to say.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ShowToast } from "../../../components/toast.tsx";
import { errorMessage } from "../../../data/load.ts";
import type { Opened } from "./opened.ts";

export interface RowForm {
  readonly open: boolean;
  readonly button: RefObject<HTMLButtonElement | null>;
  readonly note: string | undefined;
  readonly setNote: (note: string | undefined) => void;
  readonly toggle: () => void;
  /** Closes it once its key is saved. Only for a form that is still the open one. */
  readonly close: () => void;
  /** Leaves it with nothing saved. */
  readonly cancel: () => void;
}

/** `leaveTo` has the focus instead of the button when the row goes as its form is left. */
export function useRowForm(
  opened: Opened,
  id: string,
  leaveTo?: RefObject<HTMLElement | null>,
): RowForm {
  const button = useRef<HTMLButtonElement>(null);
  const [note, setNote] = useState<string>();
  const open = opened.id === id;
  const close = (): void => {
    opened.close();
    button.current?.focus();
  };
  const cancel = (): void => {
    opened.close();
    (leaveTo ?? button).current?.focus();
  };
  const toggle = (): void => {
    setNote(undefined);
    if (open) {
      cancel();
    } else {
      opened.open(id);
    }
  };
  return { open, button, note, setNote, toggle, close, cancel };
}

interface Saving {
  /** Whether the form is still on the page: its person may open something else while it saves. */
  readonly here: () => boolean;
  /** Waits for the key to be kept. A failure once the form has gone is said in a toast instead. */
  readonly saving: <T>(work: Promise<T>) => Promise<T>;
}

/** For a form that saves the key called `name`, which can take seconds. */
export function useSaving(name: string, toast: ShowToast): Saving {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return {
    here: () => mounted.current,
    saving: async (work) => {
      try {
        return await work;
      } catch (error) {
        if (!mounted.current) {
          toast(`The ${name} key wasn’t saved. ${errorMessage(error)}`, { ms: 8000 });
        }
        throw error;
      }
    },
  };
}

type Place = RefObject<HTMLElement | null>;

/** The first of these still on the page, such as a menu's button, then what stays when it goes. */
export function useFirstOf(first: Place, second?: Place, third?: Place): Place {
  return useMemo(
    () => ({
      get current() {
        const there = [first, second, third].find((each) => each?.current?.isConnected === true);
        return there?.current ?? null;
      },
    }),
    [first, second, third],
  );
}
