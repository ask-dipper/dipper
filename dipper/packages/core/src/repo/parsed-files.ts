// Up to 512K characters of published text per parser, at most 256 files or 32 full-sized ones.
// The minimum charge accounts for the keys and the parsed values of very small files.
const MAX_LENGTH = 16_384;
const MIN_CHARGE = 2_048;
const BUDGET = 32 * MAX_LENGTH;

/**
 * Per-command settings have just one current source, sometimes in two files. Only keep the
 * last successful parse, while both texts match exactly. Callers must copy anything they
 * give to a command so that another reader can't change the private value.
 */
export function latestParsed<T>(parse: (text: string, other?: string) => T) {
  let last: { text: string; other: string | undefined; value: T } | undefined;
  return (text: string, other?: string): T => {
    if (last?.text === text && last.other === other) {
      return last.value;
    }
    last = undefined;
    const value = parse(text, other);
    if (text.length + (other?.length ?? 0) <= 65_536) {
      last = { text, other, value };
    }
    return value;
  };
}

interface Entry<T> {
  readonly text: string;
  readonly value: T;
  readonly charge: number;
}

type ReadParsed<T> = (key: readonly string[], text: string, parse: () => T) => T;

/** A portion of the budget, with the least recently used files first. */
function segment<T>(budget: number, evict?: (id: string, entry: Entry<T>) => void) {
  const files = new Map<string, Entry<T>>();
  let used = 0;
  return {
    fits: (entry: Entry<T>) => used + entry.charge <= budget,
    take(id: string) {
      const entry = files.get(id);
      if (entry !== undefined) {
        files.delete(id);
        used -= entry.charge;
      }
      return entry;
    },
    put: (id: string, entry: Entry<T>) => {
      files.set(id, entry);
      used += entry.charge;
      for (const [key, oldest] of files) {
        if (used <= budget) {
          break;
        }
        files.delete(key);
        used -= oldest.charge;
        evict?.(key, oldest);
      }
    },
  };
}

/**
 * Reuse just the parsing of a published file. The caller reads its current text on every
 * request and includes any settings that affect parsing in the key. Keep a private copy so
 * changes made while editing one result cannot affect another request.
 */
export function parsedFiles<T>(keep: (value: T) => boolean = () => true): ReadParsed<T> {
  // Once full, new files compete for a quarter of the space until read again. Otherwise
  // scanning a catalog larger than the budget evicts every file just before we reach it.
  const recent = segment<T>(BUDGET / 4);
  const frequent = segment<T>((BUDGET * 3) / 4, recent.put);
  return (key, text, parse) => {
    const id = JSON.stringify(key);
    const previous = frequent.take(id) ?? recent.take(id);
    if (previous?.text === text) {
      frequent.put(id, previous);
      return structuredClone(previous.value);
    }
    const value = parse();
    if (text.length <= MAX_LENGTH && keep(value)) {
      const entry = {
        text,
        value: structuredClone(value),
        charge: Math.max(MIN_CHARGE, text.length),
      };
      const target = previous !== undefined || frequent.fits(entry) ? frequent : recent;
      target.put(id, entry);
    }
    return value;
  };
}
