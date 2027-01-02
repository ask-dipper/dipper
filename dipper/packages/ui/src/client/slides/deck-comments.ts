// A deck's pinned comments, and who else has it open (concept/slides.md#comments-and-collaboration).
// The server signs each comment and answers with every thread, so the page never sends back what
// someone else wrote. While the page shows it asks again every few seconds.
import type {
  CommentAnchor,
  DeckVisitor,
  SlideComments,
  SlideCommentThread,
} from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Api } from "../api.ts";
import { errorMessage, useLoad } from "../data/load.ts";
import { useEvery } from "../data/refresh.ts";

type Threads = readonly SlideCommentThread[];
type Saved = Promise<Threads | undefined>;

/** Where the person is in the deck. */
export type Where = Omit<DeckVisitor, "email">;

export interface DeckComments {
  readonly threads: Threads;
  /** The ids of the threads with something new to the person. */
  readonly unread: readonly string[];
  /** The ids of the comments whose words they may change, and of those they may delete. */
  readonly editable: readonly string[];
  readonly deletable: readonly string[];
  readonly canComment: boolean;
  /** Why the comments couldn't be read, or the last change to them wasn't saved. */
  readonly problem?: string | undefined;
  /** Each settles with the threads as saved, or undefined when the change was refused. */
  readonly add: (anchor: CommentAnchor, text: string, aimedAtDipper: boolean) => Saved;
  readonly reply: (thread: string, text: string) => Saved;
  readonly resolve: (thread: string, resolved: boolean) => Saved;
  readonly edit: (thread: string, message: string, text: string) => Saved;
  readonly remove: (thread: string, message: string) => Saved;
  /** Marks the thread seen up to its newest comment. */
  readonly see: (thread: string) => void;
  /** Reads the emails of everyone a comment can name. */
  readonly people: () => Promise<readonly string[]>;
}

export type CommentsApi = Pick<
  Api,
  | "listSlideComments"
  | "addSlideComment"
  | "replyToSlideComment"
  | "resolveSlideComment"
  | "editSlideComment"
  | "deleteSlideComment"
  | "seeSlideComments"
  | "slidePeople"
  | "hereOnSlide"
>;

/** Before the first answer, which says otherwise to someone who can only view. */
const NONE: SlideComments = {
  threads: [],
  unread: [],
  editable: [],
  deletable: [],
  canComment: true,
};

/** How often an open page says where it is. The server forgets it after three it misses. */
const HERE_EVERY_MS = 5000;

/** Says where the person is, at once when they move and every few seconds, for what comes back. */
function useHere(app: string, api: CommentsApi, where: Where, onComments: OnComments) {
  const [visitors, setVisitors] = useState<readonly DeckVisitor[]>([]);
  const { slide, element } = where;
  const say = useCallback(() => {
    const take = onComments();
    api.hereOnSlide(app, { slide, ...(element === undefined ? {} : { element }) }).then(
      ({ people, ...comments }) => {
        setVisitors(people);
        take(comments);
      },
      // The next one tries again, and a page that can't say so still works.
      () => {
        setVisitors([]);
      },
    );
  }, [api, app, slide, element, onComments]);
  useEffect(say, [say]);
  useEvery(say, HERE_EVERY_MS);
  return visitors;
}

/** Called as a read starts, for what takes its answer. */
type OnComments = () => (comments: SlideComments) => void;

export function useDeckComments(
  app: string,
  api: CommentsApi,
  where: Where,
): { readonly comments: DeckComments; readonly visitors: readonly DeckVisitor[] } {
  const load = useLoad(useCallback(async () => api.listSlideComments(app), [api, app]));
  const [refused, setRefused] = useState<string>();
  const { change } = load;
  // A read that started before a change was saved would take the change back off the page.
  const changes = useRef(0);
  const onComments = useCallback<OnComments>(() => {
    const before = changes.current;
    return (next) => {
      if (changes.current === before) {
        change(() => next);
      }
    };
  }, [change]);
  const visitors = useHere(app, api, where, onComments);
  const actions = useMemo(() => {
    const keep = async (answer: Promise<SlideComments>): Promise<Threads> => {
      changes.current += 1;
      const next = await answer;
      changes.current += 1;
      change(() => next);
      return next.threads;
    };
    const save = async (answer: Promise<SlideComments>): Saved => {
      try {
        const threads = await keep(answer);
        setRefused(undefined);
        return threads;
      } catch (error) {
        setRefused(errorMessage(error));
        return undefined;
      }
    };
    return {
      add: async (anchor, text, aimedAtDipper) =>
        save(api.addSlideComment(app, { anchor, text, aimedAtDipper })),
      reply: async (thread, text) => save(api.replyToSlideComment(app, thread, text)),
      resolve: async (thread, resolved) => save(api.resolveSlideComment(app, thread, resolved)),
      edit: async (thread, message, text) => save(api.editSlideComment(app, thread, message, text)),
      remove: async (thread, message) => save(api.deleteSlideComment(app, thread, message)),
      // One that isn't marked stays new, which costs the person nothing.
      see: (thread) => void keep(api.seeSlideComments(app, thread)).catch(() => undefined),
      people: async () => api.slidePeople(app),
    } satisfies Partial<DeckComments>;
  }, [api, app, change]);
  const comments = useMemo(
    () => ({
      ...(load.state === "loaded" ? load.value : NONE),
      problem: refused ?? (load.state === "failed" ? load.message : undefined),
      ...actions,
    }),
    [actions, load, refused],
  );
  return { comments, visitors };
}
