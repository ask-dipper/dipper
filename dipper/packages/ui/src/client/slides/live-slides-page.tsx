// Live backend-connected host for Dipper Slides inside OpenedApp:
// 1) Runs Cube datasets, 2) Persists canvas edits to the shared draft,
// 3) Exports real PDF/PNG/PPTX via export.app, 4) Persists comments & hands off to Dipper chat,
// 5) Persists workspace brand themes & company layouts.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  buildSlidesPptx,
  type App,
  type ExportedFile,
  type SlideCommentThread,
  type Slides,
  type SlideTable,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import type { Api, AppApi } from "../api.ts";
import { usePageChat } from "../page-chat.ts";
import type { DraftOnPage } from "../drafts/use-draft.ts";
import { useDeckComments, type CommentsApi } from "./deck-comments.ts";
import { readSlideTables } from "./slide-tables.ts";
import { SlidesPage } from "./slides-page.tsx";

type LiveSlidesApi = Pick<AppApi, "runDataset"> &
  CommentsApi &
  Partial<Pick<Api, "exportApp" | "getSlideBrand" | "saveSlideBrand">>;

interface LiveSlidesPageProps {
  readonly appId: string;
  readonly title: string;
  readonly heading?: ReactNode;
  readonly app: { readonly datasets?: App["datasets"] | undefined; readonly slides: Slides };
  readonly draft: DraftOnPage;
  readonly editable: boolean;
  readonly api: LiveSlidesApi;
}

function triggerFileDownload(file: ExportedFile): void {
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

function triggerPptxDownload(
  appId: string,
  deck: Slides,
  datasets: Readonly<Record<string, SlideTable>>,
): void {
  const bytes = buildSlidesPptx(deck, datasets);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const url = URL.createObjectURL(
    new Blob([copy], {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${appId}.pptx`;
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
    return `${String(idx + 1)}. ${slideLabel}, ${target}: ${body}`;
  });
  return `Update slide deck "${appId}" in a draft to address these pinned comments, then fix what app.check finds:\n\n${lines.join("\n")}`;
}

function useLiveSlideDatasets(
  appId: string,
  datasetKey: string,
  hasDraft: boolean,
  runDataset: LiveSlidesApi["runDataset"],
): Readonly<Record<string, SlideTable>> {
  const [datasets, setDatasets] = useState<Readonly<Record<string, SlideTable>>>({});
  useEffect(() => {
    const names = datasetKey === "" ? [] : datasetKey.split(",");
    if (names.length === 0) {
      return undefined;
    }
    const controller = new AbortController();
    // A dataset that can't be read leaves its own elements empty, and the rest of the deck shows.
    void readSlideTables(
      names,
      async (name) => runDataset(appId, name, {}, { draft: hasDraft, signal: controller.signal }),
      () => true,
    ).then((tables) => {
      if (!controller.signal.aborted) {
        setDatasets(tables);
      }
    });
    return () => {
      controller.abort();
    };
  }, [appId, datasetKey, hasDraft, runDataset]);
  return datasets;
}

async function downloadExport(
  appId: string,
  api: LiveSlidesApi,
  format: "pdf" | "png",
  slideId: string,
): Promise<void> {
  if (api.exportApp === undefined) {
    throw new Error("This page can't make a file of the deck.");
  }
  const slide = format === "png" ? { slide: slideId } : {};
  triggerFileDownload(await api.exportApp({ app: appId, inputs: {}, format, ...slide }));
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
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);
  return brandLibrary;
}

export function LiveSlidesPage({
  appId,
  title,
  heading,
  app,
  draft,
  editable,
  api,
}: LiveSlidesPageProps): ReactNode {
  const datasetKey = Object.keys(app.datasets ?? {}).join(",");
  const datasets = useLiveSlideDatasets(
    appId,
    datasetKey,
    draft.view !== undefined,
    api.runDataset,
  );
  const comments = useDeckComments(appId, api);
  const brandLibrary = useBrandLibrary(api);
  const sendToDipper = useSendToDipper(appId);
  const initialSlideId =
    typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("slide") ?? undefined)
      : undefined;

  return (
    <SlidesPage
      appId={appId}
      title={title}
      heading={heading}
      deck={app.slides}
      datasets={datasets}
      editable={editable}
      initialSlideId={initialSlideId}
      initialBrandLibrary={brandLibrary}
      comments={comments}
      onSaveEdits={editable ? draft.actions.edit : undefined}
      onChangeBrandLibrary={(next) => {
        void api.saveSlideBrand?.(next).catch(() => undefined);
      }}
      onSendToDipper={sendToDipper}
      onExport={async (format, slideId, deck) => {
        if (format === "pptx") {
          triggerPptxDownload(appId, deck, datasets);
        } else {
          await downloadExport(appId, api, format, slideId);
        }
      }}
    />
  );
}
