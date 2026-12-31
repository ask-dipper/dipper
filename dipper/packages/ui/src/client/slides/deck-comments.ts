// A deck's pinned comments (concept/slides.md#comments-and-collaboration). The server signs each one
// and answers with every thread, so the page never sends back what someone else wrote.
import type { CommentAnchor, SlideCommentThread } from "@dipper/core/browser";
import { useCallback, useMemo, useState } from "react";
import type { Api } from "../api.ts";
import { errorMessage, listOf, useLoad } from "../data/load.ts";

type Threads = readonly SlideCommentThread[];

export interface DeckComments {
  readonly threads: Threads;
  /** Why the comments couldn't be read, or the last change to them wasn't saved. */
  readonly problem?: string | undefined;
  /** Each settles with the threads as saved, or undefined when the change was refused. */
  readonly add: (
    anchor: CommentAnchor,
    text: string,
    aimedAtDipper: boolean,
  ) => Promise<Threads | undefined>;
  readonly reply: (thread: string, text: string) => Promise<Threads | undefined>;
  readonly resolve: (thread: string, resolved: boolean) => Promise<Threads | undefined>;
}

export type CommentsApi = Pick<
  Api,
  "listSlideComments" | "addSlideComment" | "replyToSlideComment" | "resolveSlideComment"
>;

export function useDeckComments(app: string, api: CommentsApi): DeckComments {
  const load = useLoad(useCallback(async () => api.listSlideComments(app), [api, app]));
  const [refused, setRefused] = useState<string>();
  const { change } = load;
  return useMemo(() => {
    const save = async (answer: Promise<SlideCommentThread[]>): Promise<Threads | undefined> => {
      try {
        const next = await answer;
        change(() => next);
        setRefused(undefined);
        return next;
      } catch (error) {
        setRefused(errorMessage(error));
        return undefined;
      }
    };
    return {
      threads: listOf(load),
      problem: refused ?? (load.state === "failed" ? load.message : undefined),
      add: async (anchor, text, aimedAtDipper) =>
        save(api.addSlideComment(app, { anchor, text, aimedAtDipper })),
      reply: async (thread, text) => save(api.replyToSlideComment(app, thread, text)),
      resolve: async (thread, resolved) => save(api.resolveSlideComment(app, thread, resolved)),
    };
  }, [api, app, change, load, refused]);
}
