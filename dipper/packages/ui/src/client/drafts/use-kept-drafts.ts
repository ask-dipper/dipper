import type { ListedDraft } from "@dipper/core/browser";
import { useCallback } from "react";
import type { Api } from "../api.ts";
import { listOf, useLoad } from "../data/load.ts";

/**
 * The drafts of `kinds`, which are the ones the person may publish. While they load, and where they
 * can't be read, there are none: the page is for browsing first, and drafts are extra.
 */
export function useKeptDrafts(
  api: Pick<Api, "listKeptDrafts">,
  kinds: readonly string[],
): readonly ListedDraft[] {
  // As one string, a new list of the same kinds doesn't read again.
  const asked = kinds.join(" ");
  const read = useCallback(async () => {
    const lists = await Promise.all(asked.split(" ").map(async (kind) => api.listKeptDrafts(kind)));
    return lists.flat();
  }, [api, asked]);
  return listOf(useLoad(asked === "" ? undefined : read));
}
