// Grep the reader's view, never the repository. One process can match many small documents:
// grep reports absolute line numbers, and we give every document its own line numbers,
// surrounding lines and match limit. Even a very large -C can't show the next document.
import { execFile } from "node:child_process";
import type { ContextDocument, ContextItem } from "../chat/context-documents.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { printDocument } from "../markdown.ts";
import type { Grep } from "./context-grep-options.ts";
import { eligible, listingOf, type Search } from "./context-page.ts";

const BATCH_SIZE = 512 * 1024;
const EXCERPT_SIZE = 4096;
const TIMEOUT = 3000;

/** No paths, caller environment or shell. Never echo the command, documents or stderr in errors. */
async function runGrep(args: string[], input: string, timeout: number): Promise<string> {
  const options = {
    env: { LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8" },
    cwd: "/",
    timeout,
    killSignal: "SIGKILL" as const,
    maxBuffer: 12 * 1024 * 1024,
  };
  // Bound memory as well as time on hosted Linux. A short regex can expand enormously.
  const linux = process.platform === "linux";
  const program = linux ? "/usr/bin/prlimit" : "/usr/bin/grep";
  const argv = linux ? ["--as=134217728", "--", "/usr/bin/grep", ...args] : args;
  return new Promise((resolve, reject) => {
    const child = execFile(program, argv, options, (error, stdout, stderr) => {
      if (!error || (error.code === 1 && stderr === "")) {
        resolve(stdout);
      } else if (error.code === 2) {
        reject(
          invalidInput(
            "Invalid grep expression. Check the pattern, use -E for extended regular expressions or -F for literal text.",
          ),
        );
      } else {
        reject(
          new CommandError(
            "upstream",
            "Grep couldn't finish. Narrow the search or simplify the pattern.",
          ),
        );
      }
    });
    // An invalid pattern can close the pipe before the first write. The exit code explains why.
    child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") {
        child.kill("SIGKILL");
        reject(new CommandError("upstream", "Grep couldn't read the documents."));
      }
    });
    child.stdin?.end(input);
  });
}

/** Rebuild front matter from visible fields only, including for legacy rows. */
export function rendered(doc: ContextDocument): string {
  const { type, title, topics, aliases, description, summary, event, from, to } = doc;
  const header = {
    type,
    title,
    ...(topics.length && { topics }),
    ...(aliases.length && { aliases }),
    ...(doc.activation === "always" && { activation: doc.activation }),
    audience: doc.audience,
    alwaysFor: doc.alwaysFor,
    description,
    summary,
    ...(event && {
      eventType: event.type,
      dates: event.dates,
      scope: event.scope,
      link: event.link,
    }),
    ...(type === "note" && (from !== undefined || to !== undefined) && { effective: { from, to } }),
  };
  const text = printDocument(header, doc.text);
  return text.endsWith("\n") ? text : `${text}\n`;
}

interface Source {
  readonly doc: ContextDocument;
  readonly lines: string[];
  readonly offset: number;
  /** Zero-based document line to the matched text(s) on that line. */
  readonly hits: Map<number, string[]>;
}

function* batches(documents: ContextDocument[]) {
  let sources: Source[] = [];
  let input = "";
  let offset = 0;
  for (const doc of documents) {
    const text = rendered(doc);
    const lines = text.slice(0, -1).split("\n");
    sources.push({ doc, lines, offset, hits: new Map() });
    input += text;
    offset += lines.length;
    if (input.length >= BATCH_SIZE) {
      yield { sources, input };
      sources = [];
      input = "";
      offset = 0;
    }
  }
  // Even an empty selection must report a bad pattern.
  if (sources.length > 0 || documents.length === 0) {
    yield { sources, input };
  }
}

function addHit(source: Source, row: number, text: string, max: number) {
  const local = row - source.offset;
  const hits = source.hits.get(local);
  if (hits) {
    hits.push(text);
  } else if (source.hits.size < max) {
    source.hits.set(local, [text]);
  }
}

function collect(sources: Source[], output: string, max: number) {
  let index = 0;
  for (const line of output.split("\n")) {
    if (line === "") {
      continue;
    }
    const colon = line.indexOf(":");
    const row = Number(line.slice(0, colon)) - 1;
    while ((sources[index + 1]?.offset ?? Infinity) <= row) {
      index++;
    }
    const source = sources[index];
    if (
      !source ||
      colon < 1 ||
      !Number.isSafeInteger(row) ||
      source.lines[row - source.offset] === undefined
    ) {
      throw new CommandError("upstream", "Grep returned an unreadable line.");
    }
    addHit(source, row, line.slice(colon + 1), max);
  }
}

function* around({ lines, hits }: Source, grep: Grep) {
  let end = -1;
  for (const [at, matched] of hits) {
    if (grep.output === "matches") {
      for (const text of matched) {
        yield { at, text, separator: ":" };
      }
      continue;
    }
    const first = Math.max(0, at - grep.before);
    const last = Math.min(lines.length - 1, at + grep.after);
    if (end >= 0 && first > end + 1 && grep.after + grep.before > 0) {
      yield undefined;
    }
    for (let i = Math.max(first, end + 1); i <= last; i++) {
      yield { at: i, text: lines[i] ?? "", separator: hits.has(i) ? ":" : "-" };
    }
    end = last;
  }
}

function linesOf(source: Source, grep: Grep): string {
  let result = "";
  let first = true;
  for (const row of around(source, grep)) {
    if (!first) {
      result += "\n";
    }
    first = false;
    if (row === undefined) {
      result += "--";
    } else {
      const file = grep.names ? source.doc.id + row.separator : "";
      const number = grep.numbers ? String(row.at + 1) + row.separator : "";
      result += file + number + row.text;
    }
    if (result.length > EXCERPT_SIZE) {
      return `${result.slice(0, EXCERPT_SIZE).toWellFormed()}\n… (open the document with context.get)`;
    }
  }
  return result;
}

function resultOf(source: Source, grep: Grep) {
  const { doc, hits } = source;
  if (grep.output === "count") {
    return grep.names ? `${doc.id}:${String(hits.size)}` : String(hits.size);
  }
  if (grep.output === "missing") {
    return hits.size === 0 ? doc.id : undefined;
  }
  if (!hits.size) {
    return undefined;
  }
  return grep.output === "files" ? doc.id : linesOf(source, grep);
}

export async function grepDocuments(
  documents: ContextDocument[],
  q: Search,
  grep: Grep,
): Promise<ContextItem[]> {
  const results: ContextItem[] = [];
  const deadline = Date.now() + TIMEOUT;
  for (const { sources, input } of batches(documents.filter((doc) => eligible(q, doc)))) {
    const left = deadline - Date.now();
    if (left <= 0) {
      throw new CommandError(
        "upstream",
        "Grep took too long. Narrow the search or simplify the pattern.",
      );
    }
    collect(sources, await runGrep(grep.args, input, left), grep.max);
    for (const source of sources) {
      const excerpt = resultOf(source, grep);
      if (excerpt !== undefined) {
        results.push(listingOf(source.doc, excerpt));
      }
    }
  }
  return results;
}
