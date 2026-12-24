// File contents live in the open key form only. Only its Save action talks to Dipper.
import { useState } from "react";

export interface KeyValue {
  readonly text: string;
  readonly reading?: boolean;
  readonly problem?: string;
}

// Dipper Connectors caps the entire encrypted payload at 48 KiB. The server checks the
// final size including the other fields and the authenticated filename.
const MAX_BYTES = 48 * 1024;

async function readKeyFile(file: File): Promise<KeyValue> {
  if (file.size > MAX_BYTES) {
    return { text: "", problem: "Choose a JSON file no larger than 48 KiB." };
  }
  try {
    const text = await file.text();
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return { text };
    }
  } catch (error) {
    // File and parser errors can contain the filename or part of the key.
    if (!(error instanceof SyntaxError)) {
      return { text: "", problem: "Couldn't read the file. Choose it again or paste the key." };
    }
  }
  return { text: "", problem: "Choose a file containing a JSON object." };
}

interface KeyValues {
  readonly entries: Readonly<Record<string, KeyValue>>;
  readonly values: Readonly<Record<string, string>>;
  readonly blocked: boolean;
  readonly change: (name: string, input: string | File) => void;
}

export function useKeyValues(): KeyValues {
  const [entries, setEntries] = useState<Record<string, KeyValue>>({});
  const change = (name: string, input: string | File): void => {
    const next = typeof input === "string" ? { text: input } : { text: "", reading: true };
    setEntries((before) => ({ ...before, [name]: next }));
    if (typeof input !== "string") {
      void readKeyFile(input).then((read) => {
        // A new selection or a paste takes precedence over a slow local read.
        setEntries((current) => (current[name] === next ? { ...current, [name]: read } : current));
      });
    }
  };
  return {
    entries,
    change,
    values: Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, entry.text])),
    blocked: Object.values(entries).some(
      (entry) => entry.reading === true || entry.problem !== undefined,
    ),
  };
}
