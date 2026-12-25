// SQL with its keywords, functions and values colored, wherever a page shows some.
import type { ReactNode } from "react";
import { sqlTokens, type SqlTokenKind } from "./sql-highlight.ts";

// The series colors, which have a light and a dark value, so the code reads in both modes.
const TOKEN_CLASS: Record<SqlTokenKind, string | undefined> = {
  plain: undefined,
  keyword: "text-look-sky",
  function: "text-look-teal",
  string: "text-look-sage",
  number: "text-look-honey",
  comment: "text-fg-3 italic",
  jinja: "text-look-plum",
};

export function SqlText({ sql }: { readonly sql: string }): ReactNode {
  return sqlTokens(sql).map((token, index) => {
    const className = TOKEN_CLASS[token.kind];
    return className === undefined ? (
      token.text
    ) : (
      // The pieces never move, so their place is a stable key.
      <span key={String(index)} className={className}>
        {token.text}
      </span>
    );
  });
}
