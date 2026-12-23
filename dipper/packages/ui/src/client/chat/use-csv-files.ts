// The CSV files waiting in the ask box (concept/data-stack.md#seeds): attached, pasted, or dropped,
// read, and held until the message is sent or the person removes them. They don't depend on the
// AI model reading images, since it is sent only a note of each.
import { useCallback } from "react";
import { isCsv, readCsv, TOO_MANY_FILES, tooLarge, UNREADABLE_FILE } from "./csv-files.ts";
import { useHeld, type Held } from "./use-held.ts";
import { MAX_FILES, type CsvFile } from "@dipper/agent/browser";

/** The CSV files held, and a way to add the ones among files. False when there are none. */
export type CsvFiles = Held<CsvFile> & { readonly add: (files: readonly File[]) => boolean };

export function useCsvFiles(): CsvFiles {
  const held = useHeld<CsvFile>(UNREADABLE_FILE);
  const { left, prepare, setNote } = held;
  const add = useCallback(
    (all: readonly File[]): boolean => {
      const found = all.filter(isCsv);
      if (found.length === 0) {
        return false;
      }
      const large = found.map(tooLarge).find((reason) => reason !== undefined);
      const small = found.filter((file) => tooLarge(file) === undefined);
      const taken = small.slice(0, left(MAX_FILES));
      setNote(large ?? (taken.length < small.length ? TOO_MANY_FILES : undefined));
      prepare(taken, readCsv);
      return true;
    },
    [left, prepare, setNote],
  );
  return { ...held, add };
}
