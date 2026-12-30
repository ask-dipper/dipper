// The address of one entry on the page What Dipper knows, so a chat answer can link to the exact
// version it read and a person can put it right there.

export interface KnowledgeEntry {
  readonly id: string;
  /** One exact version. Without it, the entry as it is today. */
  readonly revision?: string | undefined;
}

export function knowledgeLink({ id, revision }: KnowledgeEntry): string {
  const search = new URLSearchParams({ open: id, ...(revision === undefined ? {} : { revision }) });
  return `/knowledge?${search.toString()}`;
}

/** The entry an address opens, if it names one. */
export function linkedEntry(search: string): KnowledgeEntry | undefined {
  const params = new URLSearchParams(search);
  const id = params.get("open");
  return id === null || id === ""
    ? undefined
    : { id, revision: params.get("revision") ?? undefined };
}
