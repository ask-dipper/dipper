// A story of a page that reads its view from the address, such as the Apps page's
// "?filter=pinned" or the Metrics page's "#sales.returns". Storybook's own path and query stay.

/**
 * A story's `beforeEach` that adds a query, a hash, or both to the address, and puts the address
 * back when the story is left.
 */
export function atAddress(suffix: string): () => () => void {
  return () => {
    const before = window.location.href;
    const next = new URL(before);
    const asked = new URL(suffix, before);
    for (const [name, value] of asked.searchParams) {
      next.searchParams.set(name, value);
    }
    next.hash = asked.hash;
    window.history.replaceState(null, "", next);
    return () => {
      window.history.replaceState(null, "", before);
    };
  };
}
