// Live backend-connected host for Dipper Slides inside OpenedApp:
// 1) Runs Cube datasets, 2) Persists canvas edits to draft via api.editApp,
// 3) Exports real PDF/PNG/PPTX via export.app, 4) Persists comments & hands off to Dipper chat,
// 5) Persists workspace brand themes & company layouts.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  buildSlidesPptx,
  type App,
  type ExportedFile,
  type SlideCommentThread,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import type { Api, AppApi } from "../api.ts";
import { usePageChat } from "../page-chat.ts";
import type { SlideDatasetTable } from "./slide-chart.tsx";
import { diffSlidesToOps } from "./deck-diff.ts";
import { SlidesPage } from "./slides-page.tsx";

export type LiveSlidesApi = Pick<AppApi, "runDataset"> &
  Partial<
    Pick<
      Api,
      | "editApp"
      | "exportApp"
      | "getSlideBrand"
      | "saveSlideBrand"
      | "listSlideComments"
      | "saveSlideComments"
    >
  >;

interface LiveSlidesPageProps {
  readonly appId: string;
  readonly title: string;
  readonly heading?: ReactNode;
  readonly app: { readonly datasets?: App["datasets"] | undefined; readonly slides: Slides };
  readonly hasDraft: boolean;
  readonly editable: boolean;
  readonly api: LiveSlidesApi;
}

function cellToPrimitive(val: unknown): string | number {
  if (typeof val === "number" || typeof val === "string") {
    return val;
  }
  if (typeof val === "boolean") {
    return String(val);
  }
  return val === null || val === undefined ? "" : JSON.stringify(val);
}

function toSlideTable(rows: readonly Readonly<Record<string, unknown>>[]): SlideDatasetTable {
  const columns = rows[0] === undefined ? [] : Object.keys(rows[0]);
  const cleanRows = rows.map((row) => {
    const out: Record<string, string | number> = {};
    for (const col of columns) {
      out[col] = cellToPrimitive(row[col]);
    }
    return out;
  });
  return { columns, rows: cleanRows };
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
  datasets: Readonly<Record<string, SlideDatasetTable>>,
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
  return `Update slide deck "${appId}" in a draft to address these pinned comments, then run app.slides.check:\n\n${lines.join("\n")}`;
}

function useLiveSlideDatasets(
  appId: string,
  datasetKey: string,
  hasDraft: boolean,
  runDataset: LiveSlidesApi["runDataset"],
): Readonly<Record<string, SlideDatasetTable>> {
  const [datasets, setDatasets] = useState<Readonly<Record<string, SlideDatasetTable>>>({});
  useEffect(() => {
    const names = datasetKey === "" ? [] : datasetKey.split(",");
    if (names.length === 0) {
      return undefined;
    }
    const controller = new AbortController();
    void Promise.all(
      names.map(async (name) => {
        try {
          const answer = await runDataset(
            appId,
            name,
            {},
            { draft: hasDraft, signal: controller.signal },
          );
          return [name, toSlideTable(answer.current.rows)] as const;
        } catch {
          return undefined;
        }
      }),
    ).then((entries) => {
      if (controller.signal.aborted) {
        return;
      }
      const next: Record<string, SlideDatasetTable> = {};
      for (const entry of entries) {
        if (entry !== undefined) {
          next[entry[0]] = entry[1];
        }
      }
      setDatasets(next);
    });
    return () => {
      controller.abort();
    };
  }, [appId, datasetKey, hasDraft, runDataset]);
  return datasets;
}

function runLiveExport(
  appId: string,
  deck: Slides,
  datasets: Readonly<Record<string, SlideDatasetTable>>,
  api: LiveSlidesApi,
  format: "pdf" | "png" | "pptx",
  slideId: string,
): void {
  if (format === "pptx") {
    triggerPptxDownload(appId, deck, datasets);
    return;
  }
  if (api.exportApp === undefined) {
    if (format === "pdf" && typeof window.print === "function") {
      window.print();
    }
    return;
  }
  void api
    .exportApp({ app: appId, inputs: {}, format, ...(format === "png" ? { slide: slideId } : {}) })
    .then(triggerFileDownload)
    .catch(() => undefined);
}

function useLiveSlideHandlers(
  appId: string,
  initialDeck: Slides,
  editable: boolean,
  datasets: Readonly<Record<string, SlideDatasetTable>>,
  api: LiveSlidesApi,
) {
  const pageChat = usePageChat();
  const savedDeckRef = useRef<Slides>(initialDeck);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    savedDeckRef.current = initialDeck;
  }, [initialDeck]);

  const handleChangeDeck = useCallback(
    (next: Slides) => {
      if (!editable || api.editApp === undefined) {
        return;
      }
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const ops = diffSlidesToOps(savedDeckRef.current, next);
        if (ops.length > 0) {
          savedDeckRef.current = next;
          void api.editApp?.(appId, ops).catch(() => undefined);
        }
      }, 350);
    },
    [api, appId, editable],
  );

  const handleExport = useCallback(
    (format: "pdf" | "png" | "pptx", slideId: string) => {
      runLiveExport(appId, savedDeckRef.current, datasets, api, format, slideId);
    },
    [api, appId, datasets],
  );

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

  return { handleChangeDeck, handleExport, handleSendToDipper, hasChat: pageChat !== undefined };
}

function useWorkspaceSlideMeta(appId: string, api: LiveSlidesApi) {
  const [brandLibrary, setBrandLibrary] = useState<WorkspaceSlideLibrary | undefined>(undefined);
  const [comments, setComments] = useState<readonly SlideCommentThread[] | undefined>(undefined);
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
    void api
      .listSlideComments?.(appId)
      .then((list) => {
        if (active) {
          setComments(list);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, appId]);
  return { brandLibrary, comments };
}

export function LiveSlidesPage({
  appId,
  title,
  heading,
  app,
  hasDraft,
  editable,
  api,
}: LiveSlidesPageProps): ReactNode {
  const datasetKey = Object.keys(app.datasets ?? {}).join(",");
  const datasets = useLiveSlideDatasets(appId, datasetKey, hasDraft, api.runDataset);
  const { brandLibrary, comments } = useWorkspaceSlideMeta(appId, api);
  const handlers = useLiveSlideHandlers(appId, app.slides, editable, datasets, api);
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
      initialComments={comments}
      onChangeDeck={handlers.handleChangeDeck}
      onChangeBrandLibrary={(next) => {
        void api.saveSlideBrand?.(next).catch(() => undefined);
      }}
      onChangeComments={(next) => {
        void api.saveSlideComments?.(appId, next).catch(() => undefined);
      }}
      onSendToDipper={handlers.hasChat ? handlers.handleSendToDipper : undefined}
      onExport={handlers.handleExport}
    />
  );
}
