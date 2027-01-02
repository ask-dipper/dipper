// The layouts a deck can use, each drawn as it would look in the deck, under whose they are
// (concept/slides.md#layouts-presets-and-brand-styling).
import {
  createSlideFromWorkspaceLayout,
  resolveWorkspaceLayouts,
  type ResolvedSlideLayout,
  type Slides,
  type SlideLayoutSource,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { Fragment, useId, useMemo, type ReactNode } from "react";
import { NO_FONTS, useDeckFonts, type ReadBrandFile } from "./brand-fonts.ts";
import type { SlideRenderContext } from "./slide-elements.tsx";
import { SlideThumb } from "./slide-filmstrip.tsx";
import { useSlideImages } from "./slide-images.ts";

/** What the previews draw with: the company's layouts and files, and the deck's own look. */
export interface PreviewSetting {
  readonly library: WorkspaceSlideLibrary;
  /** The theme the deck records, whose layouts come first. */
  readonly themeId: string | undefined;
  readonly context: SlideRenderContext;
  readonly readBrandFile: ReadBrandFile | undefined;
}

const SOURCES = ["theme", "company", "dipper"] as const;

function headingOf(from: SlideLayoutSource, { library, themeId }: PreviewSetting): string {
  if (from === "theme") {
    return library.themes.find(({ id }) => id === themeId)?.name ?? "This theme";
  }
  return from === "company" ? "Company layouts" : "Dipper layouts";
}

/** Each layout's slide, and the pictures and fonts they need beside the deck's own. */
function usePreviews({ library, themeId, context, readBrandFile }: PreviewSetting) {
  const drawn = useMemo(
    () =>
      resolveWorkspaceLayouts(library, themeId).map((layout) => ({
        layout,
        slide: createSlideFromWorkspaceLayout("preview", layout.id, {
          ...{ library, themeId, from: layout.from },
        }),
      })),
    [library, themeId],
  );
  const deck = useMemo<Slides>(
    () => ({ version: 1, slides: drawn.map(({ slide }) => slide) }),
    [drawn],
  );
  const readPicture = useMemo(
    () =>
      readBrandFile === undefined
        ? undefined
        : async (_app: string, id: string) => readBrandFile(id),
    [readBrandFile],
  );
  const { images } = useSlideImages("", deck, readPicture);
  useDeckFonts(library.fonts ?? NO_FONTS, deck, readBrandFile);
  const sample = useMemo<SlideRenderContext>(
    () => ({
      theme: context.theme,
      images: new Map([...images, ...context.images]),
      sample: true,
    }),
    [images, context.images, context.theme],
  );
  return { drawn, sample };
}

/** Every layout under its group's heading, laid out by `className` and drawn by `children`. */
export function LayoutGroups({
  setting,
  className,
  children,
}: {
  readonly setting: PreviewSetting;
  readonly className: string;
  readonly children: (layout: ResolvedSlideLayout, preview: ReactNode) => ReactNode;
}): ReactNode {
  const { drawn, sample } = usePreviews(setting);
  const heading = useId();
  return (
    <div className="flex flex-col gap-4">
      {SOURCES.map((from) => {
        const group = drawn.filter(({ layout }) => layout.from === from);
        return group.length === 0 ? null : (
          <section
            key={from}
            aria-labelledby={`${heading}-${from}`}
            className="flex flex-col gap-2"
          >
            <h3
              id={`${heading}-${from}`}
              className="text-caption font-semibold break-words text-foreground"
            >
              {headingOf(from, setting)}
            </h3>
            <div className={className}>
              {group.map(({ layout, slide }) => (
                <Fragment key={layout.id}>
                  {children(
                    layout,
                    <div
                      aria-hidden="true"
                      className="overflow-hidden rounded-md border border-border"
                    >
                      <SlideThumb slide={slide} index={0} count={1} context={sample} />
                    </div>,
                  )}
                </Fragment>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
