// Native messages from Chrome and Pi are ordered on a private port. Fragment
// the complete JSON on that port only, never in the page. Leave room for
// six-byte JSON escapes in Chrome's 1 MiB native-message limit.
interface Frames {
  readonly send: (message: object, write: (part: object) => void) => void;
  readonly read: (part: unknown, accept: (message: unknown) => void) => void;
}

export function frames(): Frames {
  const size = 128 * 1024;
  const max = 256;
  const parts: string[] = [];
  const invalid = (): never => {
    throw new Error("Invalid native message.");
  };
  const parse = (value: string): unknown => {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed;
    } catch {
      return invalid();
    }
  };
  const finish = (last: boolean, accept: (message: unknown) => void): void => {
    if (last) {
      accept(parse(parts.splice(0).join("")));
    }
  };
  return {
    send(message, write) {
      const json = JSON.stringify(message);
      if (json.length <= size) {
        write(message);
        return;
      }
      if (json.length > size * max) {
        invalid();
      }
      for (let at = 0; at < json.length; at += size) {
        write({ part: at / size, json: json.slice(at, at + size), last: at + size >= json.length });
      }
    },
    read(part, accept) {
      if (typeof part !== "object" || part === null || !("part" in part)) {
        if (parts.length !== 0) {
          invalid();
        }
        accept(part);
        return;
      }
      const fields = Object.fromEntries(Object.entries(part));
      const chunk: unknown = fields["json"];
      const last: unknown = fields["last"];
      if (
        part.part !== parts.length ||
        parts.length >= max ||
        typeof chunk !== "string" ||
        chunk.length > size ||
        typeof last !== "boolean"
      ) {
        return invalid();
      }
      parts.push(chunk);
      finish(last, accept);
    },
  };
}
