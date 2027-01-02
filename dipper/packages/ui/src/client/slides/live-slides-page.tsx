// A deck's page over its shared draft: reads its numbers as a dashboard's are read, with its inputs
// in the URL, saves hand edits to the draft, and keeps its pictures, comments and brand on the server.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  EMPTY_SLIDE_LIBRARY,
  type App,
  type ExportedFile,
  type SlideCommentThread,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import type { Api, AppApi } from "../api.ts";
import { base64Of } from "../chat/shrink-image.ts";
import { useInputs } from "../data/use-inputs.ts";
import { cubeDraftsKey, draftReads } from "../drafts/draft-reads.ts";
import type { DraftOnPage } from "../drafts/use-draft.ts";
import { usePageChat } from "../page-chat.ts";
import type { Setting } from "../states/opening.tsx";
import { useDeckComments, type CommentsApi, type Where } from "./deck-comments.ts";
import type { LiveDeck } from "./live-deck.ts";
import { useSlideImages } from "./slide-images.ts";
import { SlidesPage } from "./slides-page.tsx";
import type { SaveDeckEdits } from "./use-deck-edits.ts";

type LiveSlidesApi = AppApi &
  CommentsApi &
  Partial<
    Pick<
      Api,
      | "getSlideBrand"
      | "saveSlideBrand"
      | "getSlideImage"
      | "addSlideImage"
      | "addSlideBrandFile"
      | "addSlideBrandFont"
      | "getSlideBrandFile"
    >
  >;

interface LiveSlidesPageProps extends Setting {
  readonly title: string;
  readonly heading?: ReactNode;
  readonly app: App & { readonly slides: Slides };
  /** The draft the deck had before decks saved live, and how edits are saved. */
  readonly draft: Pick<DraftOnPage, "view"> & {
    readonly actions: { readonly edit: SaveDeckEdits };
  };
  /** The saved deck, when edits are saved live. */
  readonly live?: LiveDeck | undefined;
  readonly editable: boolean;
  readonly api: LiveSlidesApi;
}

function downloadFile(file: ExportedFile): void {
  const bin = atob(file.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: file.type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function formatCommentPrompt(
  appId: string,
  threads: readonly SlideCommentThread[],
  deck: Slides,
): string {
  const lines = threads.map((thread, idx) => {
    const slideIdx = deck.slides.findIndex((s) => s.id === thread.anchor.slideId);
    const slideLabel =
      slideIdx >= 0
        ? `Slide ${String(slideIdx + 1)} (${thread.anchor.slideId})`
        : thread.anchor.slideId;
    const target =
      thread.anchor.kind === "element"
        ? `element "${thread.anchor.elementId}"`
        : `region (${String(thread.anchor.box.x)},${String(thread.anchor.box.y)} ${String(thread.anchor.box.w)}x${String(thread.anchor.box.h)}, elements: ${thread.anchor.elementIds.join(", ") || "none"})`;
    const body = thread.messages.map((m) => `${m.author}: ${m.text}`).join(" | ");
    return `${String(idx + 1)}. Thread ${thread.id}, ${slideLabel}, ${target}: ${body}`;
  });
  return `Update slide deck "${appId}" to address these pinned comments, then run app.check. Then answer each thread with app.slides.comments.reply, saying in a sentence what you changed or why you didn't, with changedElementIds. Leave resolving them to me.\n\n${lines.join("\n")}`;
}

function useSendToDipper(appId: string) {
  const pageChat = usePageChat();
  const handleSendToDipper = useCallback(
    (threads: readonly SlideCommentThread[], deck: Slides) => {
      if (threads.length === 0) {
        return;
      }
      const prompt = formatCommentPrompt(appId, threads, deck);
      if (pageChat?.ask !== undefined) {
        pageChat.ask({ text: prompt });
      } else {
        pageChat?.askAbout?.({ draft: prompt });
      }
    },
    [appId, pageChat],
  );

  return pageChat === undefined ? undefined : handleSendToDipper;
}

function useBrandLibrary(api: LiveSlidesApi): WorkspaceSlideLibrary | undefined {
  const [brandLibrary, setBrandLibrary] = useState<WorkspaceSlideLibrary | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void api
      .getSlideBrand?.()
      .then((lib) => {
        if (active) {
          setBrandLibrary(lib);
        }
      })
      .catch(() => {
        if (active) {
          setBrandLibrary(EMPTY_SLIDE_LIBRARY);
        }
      });
    return () => {
      active = false;
    };
  }, [api]);
  return brandLibrary;
}

/**
 * The deck's reads, of its draft while it has one. Each change to its datasets or its freeze makes
 * reads of its own, which the page's row cache goes by, so rows never outlive what they came from.
 */
function useDeckReads(
  api: AppApi,
  app: LiveSlidesPageProps["app"],
  view: DraftOnPage["view"],
): AppApi {
  const cubeDrafts = cubeDraftsKey(view);
  const source = JSON.stringify([app.datasets, app.slides.frozen?.snapshot]);
  const drafted = view !== undefined;
  const made = useMemo(() => {
    const { datasetSource: _shared, ...reads } = drafted ? draftReads(api, { cubeDrafts }) : api;
    return { source, reads };
  }, [api, cubeDrafts, drafted, source]);
  return made.reads;
}

/** What only an editor does, each settling once the server has answered. */
function editorActions(
  api: LiveSlidesApi,
  app: string,
  draft: LiveSlidesPageProps["draft"],
): Pick<
  Parameters<typeof SlidesPage>[0],
  "onSaveEdits" | "onAddImage" | "onAddBrandFile" | "onAddBrandFont" | "onChangeBrandLibrary"
> {
  const { addSlideImage, getSlideBrand, saveSlideBrand } = api;
  return {
    onSaveEdits: draft.actions.edit,
    onAddBrandFile: api.addSlideBrandFile,
    onAddBrandFont: api.addSlideBrandFont,
    ...(addSlideImage === undefined
      ? {}
      : {
          onAddImage: async (file) =>
            addSlideImage(app, {
              name: file.name.slice(0, 160),
              dataUrl: `data:${file.type};base64,${await base64Of(file)}`,
            }),
        }),
    // Saving replaces the whole library, so a change starts from the newest one, never the page's.
    ...(getSlideBrand === undefined || saveSlideBrand === undefined
      ? {}
      : {
          onChangeBrandLibrary: async (change) => saveSlideBrand(change(await getSlideBrand())),
        }),
  };
}

/** The slide and the comment thread the page's address names, as it was opened. */
function useOpenedAt({ slides }: Slides) {
  const [opened] = useState(() => {
    const search = new URLSearchParams(window.location.search);
    return {
      initialSlideId: search.get("slide") ?? slides[0]?.id ?? "s1",
      initialCommentId: search.get("comment") ?? undefined,
    };
  });
  return opened;
}

/** Reads the newest saved deck, for one that saves live. */
function newestOf(live: LiveDeck | undefined, refresh: () => Promise<void>) {
  return live === undefined
    ? undefined
    : async () => {
        await refresh();
        return live.newest();
      };
}

export function LiveSlidesPage({
  title,
  heading,
  app,
  draft,
  live,
  editable,
  api,
  ...setting
}: LiveSlidesPageProps): ReactNode {
  const { inputs, change } = useInputs(app, setting.weekStart);
  const reads = useDeckReads(api, app, draft.view);
  const { images } = useSlideImages(app.id, app.slides, api.getSlideImage);
  const opened = useOpenedAt(app.slides);
  const [where, setWhere] = useState<Where>({ slide: opened.initialSlideId });
  const { comments, visitors, refresh } = useDeckComments(app.id, api, where, live);
  const onWhere = useCallback((slide: string, element: string | null) => {
    setWhere({ slide, ...(element === null ? {} : { element }) });
  }, []);
  const brandLibrary = useBrandLibrary(api);
  const sendToDipper = useSendToDipper(app.id);
  const { exportApp } = api;
  // A file is made of the saved deck, so one with a draft from before has none to download.
  const canExport = exportApp !== undefined && draft.view === undefined;

  return (
    <SlidesPage
      {...setting}
      {...(editable ? editorActions(api, app.id, draft) : {})}
      saving={editable ? live?.saving : undefined}
      readNewest={editable ? newestOf(live, refresh) : undefined}
      app={app}
      title={title}
      heading={heading}
      api={reads}
      inputs={inputs}
      onChangeInput={change}
      images={images}
      readBrandFile={api.getSlideBrandFile}
      editable={editable}
      {...opened}
      visitors={visitors}
      onWhere={onWhere}
      initialBrandLibrary={brandLibrary}
      comments={comments}
      onSendToDipper={sendToDipper}
      onExport={
        canExport
          ? async (format, slideId) => {
              const slide = format === "png" ? { slide: slideId } : {};
              downloadFile(await exportApp({ app: app.id, inputs, format, ...slide }));
            }
          : undefined
      }
    />
  );
}
