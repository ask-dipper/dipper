// Which one thing on the page is open: a key’s form, a model picker, or a new source’s key. Opening
// one closes the other, so there is one main button at a time.
import { useCallback, useMemo, useState } from "react";

export interface Opened {
  readonly id: string | undefined;
  readonly open: (id: string) => void;
  readonly close: () => void;
  /** Opens this one, or closes it when it is the open one. */
  readonly toggle: (id: string, on: boolean) => void;
}

export function useOpened(): Opened {
  const [id, setId] = useState<string>();
  const open = useCallback((next: string): void => {
    setId(next);
  }, []);
  const close = useCallback((): void => {
    setId(undefined);
  }, []);
  const toggle = useCallback((which: string, on: boolean): void => {
    setId((now) => (on ? which : now === which ? undefined : now));
  }, []);
  return useMemo(() => ({ id, open, close, toggle }), [id, open, close, toggle]);
}

/** The names of the things that open. */
export const keyForm = (provider: string): string => `key:${provider}`;
export const picker = (role: string): string => `picker:${role}`;
export const sourceKeyForm = (file: string): string => `source-key:${file}`;
/** What to load with a key that is saved, by its settings file. */
export const turnOnForm = (file: string): string => `turn-on:${file}`;
export const NEW_SOURCE_KEY = "new-source-key";
