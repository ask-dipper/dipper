// Reads SQL a piece at a time, far enough to tell a parameter or a name from the same letters
// inside text, a quoted name, or a comment. No DuckDB here, so browser code can import it
// (apps/derived.ts, through @dipper/core/browser).

/**
 * One piece of SQL: text in quotes, a name in quotes, a comment to the end of its line, the start
 * of text between dollar signs or of a comment between slashes, a parameter, a word, or one
 * character. A word comes before a parameter so that a$b stays one name.
 */
const PIECE =
  /e'(?:[^'\\]|\\.|'')*'|'(?:[^']|'')*'|"(?<quoted>(?:[^"]|"")*)"|--[^\n]*|(?<dollars>\$(?:[a-z_]\w*)?\$)|(?<comment>\/\*)|(?<word>[\p{L}_][\p{L}\p{N}_$]*)|\$(?<parameter>[a-z_]\w*)|[^]/iuy;

export interface Piece {
  readonly end: number;
  /** The name, when the piece is a parameter. */
  readonly parameter?: string;
  /** The name, when the piece is a word or a name in quotes: a table, a column, or a keyword. */
  readonly name?: string;
}

type Groups = Readonly<Record<string, string | undefined>>;

/** The piece of the SQL that starts at `at`. */
export function pieceAt(sql: string, at: number): Piece {
  PIECE.lastIndex = at;
  const match = PIECE.exec(sql);
  const end = at + Math.max(match?.[0].length ?? 0, 1);
  const groups: Groups = match?.groups ?? {};
  return skipped(sql, end, groups) ?? named(end, groups);
}

/** Text between dollar signs or a comment between slashes, read to where it closes. */
function skipped(sql: string, end: number, { dollars, comment }: Groups): Piece | undefined {
  if (dollars !== undefined) {
    const close = sql.indexOf(dollars, end);
    return { end: close === -1 ? sql.length : close + dollars.length };
  }
  return comment === undefined ? undefined : { end: commentEnd(sql, end) };
}

function named(end: number, { parameter, word, quoted }: Groups): Piece {
  if (parameter !== undefined) {
    return { end, parameter };
  }
  const name = word ?? quoted?.replaceAll('""', '"');
  return name === undefined ? { end } : { end, name };
}

/** Where a comment between slashes ends. One may hold another. */
function commentEnd(sql: string, from: number): number {
  let depth = 1;
  let at = from;
  while (depth > 0 && at < sql.length) {
    const pair = sql.slice(at, at + 2);
    depth += pair === "/*" ? 1 : 0;
    depth -= pair === "*/" ? 1 : 0;
    at += pair === "/*" || pair === "*/" ? 2 : 1;
  }
  return at;
}
