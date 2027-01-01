// Headless export view for Playwright PDF (one 1600x900 16:9 page per slide) and single-slide PNG.
// It marks itself ready once its components have drawn and its numbers and pictures are read, so a
// file never misses one.
import type { App, Slide, Slides } from "@dipper/core/browser";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@dipper/core/browser";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import type { AppApi, Inputs } from "../api.ts";
import { useAppPage } from "../app-view/app-view.tsx";
import { awaitedIds, ReadyProvider, useReady } from "../data/ready.tsx";
import { PageProvider } from "../page.ts";
import type { Setting } from "../states/opening.tsx";
import { useDark } from "../theme/mode.ts";
import { SlideFooter } from "./slide-canvas.tsx";
import { SlideElementView, type SlideRenderContext } from "./slide-elements.tsx";
import { useSlideImages, type ReadSlideImage } from "./slide-images.ts";

interface SlidesExportViewProps extends Setting {
  readonly app: App & { readonly slides: Slides };
  readonly api: AppApi & { readonly getSlideImage?: ReadSlideImage | undefined };
  readonly inputs: Inputs;
  /** The one slide to draw. Every slide that isn't hidden otherwise. */
  readonly slideId?: string | undefined;
}

/** The app with only the slides the file holds, so nothing waits on the others. */
function useExported(
  app: SlidesExportViewProps["app"],
  slideId: string | undefined,
): SlidesExportViewProps["app"] {
  return useMemo(() => {
    const { slides } = app.slides;
    const visible = slides.filter((slide) => slide.hidden !== true);
    const selected =
      slideId === undefined ? visible : slides.filter((slide) => slide.id === slideId);
    const shown = selected.length > 0 ? selected : slides.slice(0, 1);
    // A file has no filters to wait for.
    const { inputs: _inputs, ...rest } = app;
    return { ...rest, slides: { ...app.slides, slides: shown } };
  }, [app, slideId]);
}

function ExportedSlide({
  slide,
  index,
  count,
  context,
}: {
  readonly slide: Slide;
  readonly index: number;
  readonly count: number;
  readonly context: SlideRenderContext;
}): ReactNode {
  const sorted = [...slide.elements].sort((a, b) => (a.at.z ?? 1) - (b.at.z ?? 1));
  return (
    <section
      data-slide={slide.id}
      className="relative overflow-hidden"
      style={{
        width: `${String(SLIDE_WIDTH)}px`,
        height: `${String(SLIDE_HEIGHT)}px`,
        backgroundColor: slide.background ?? context.theme?.background ?? "var(--theme-card)",
        breakAfter: "page",
      }}
    >
      {sorted.map((element) => (
        <div
          key={element.id}
          style={{
            position: "absolute",
            left: `${String(element.at.x)}px`,
            top: `${String(element.at.y)}px`,
            width: `${String(element.at.w)}px`,
            height: `${String(element.at.h)}px`,
            zIndex: element.at.z ?? 1,
          }}
        >
          <SlideElementView slide={slide} element={element} context={context} editingText={false} />
        </div>
      ))}
      <SlideFooter context={context} slideIndex={index} slideCount={count} />
    </section>
  );
}

export function SlidesExportView(props: SlidesExportViewProps): ReactNode {
  const { theme, api, slideId, inputs } = props;
  const shown = useExported(props.app, slideId);
  const { slides: deck } = shown;
  // The reads keep the deck's inputs, which its datasets name.
  const saved = useMemo(() => ({ ...props.app, slides: deck }), [props.app, deck]);
  const drawn = useAppPage({ ...props, app: saved }, inputs);
  // A table on a slide keeps to its box, where a dashboard's grows in a file.
  const page = useMemo(() => ({ ...drawn, embedded: true, fileRows: undefined }), [drawn]);
  const ids = useMemo(() => awaitedIds(shown), [shown]);
  const [componentsDrawn, report] = useReady(ids);
  const { images, ready: imagesRead } = useSlideImages(shown.id, deck, api.getSlideImage);
  const read = [...page.datasets.values()].every((load) => load.state !== "loading");
  const colors: CSSProperties = useDark() ? theme.chart.dark : theme.chart.light;
  const context = useMemo<SlideRenderContext>(
    () => ({ images, theme: deck.theme }),
    [images, deck.theme],
  );
  return (
    <PageProvider value={page}>
      <ReadyProvider value={report}>
        <div
          data-app=""
          data-slides-export=""
          data-ready={componentsDrawn && imagesRead && read ? "" : undefined}
          className="bg-background"
          style={colors}
        >
          {deck.slides.map((slide, index) => (
            <ExportedSlide
              key={slide.id}
              slide={slide}
              index={slideId === undefined ? index : numberOf(props.app.slides, slide)}
              count={props.app.slides.slides.filter((each) => each.hidden !== true).length}
              context={context}
            />
          ))}
        </div>
      </ReadyProvider>
    </PageProvider>
  );
}

/** The slide's place among those the deck shows, as its whole file numbers it. */
const numberOf = (deck: Slides, slide: Slide): number =>
  Math.max(
    0,
    deck.slides.filter((each) => each.hidden !== true).findIndex((each) => each.id === slide.id),
  );
