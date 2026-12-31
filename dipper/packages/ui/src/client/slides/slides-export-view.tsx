// Headless export view for Playwright PDF (one 1600x900 16:9 page per slide) and single-slide PNG.
import type { ReactNode } from "react";
import { SLIDE_HEIGHT, SLIDE_WIDTH, type BrandAsset, type Slides } from "@dipper/core/browser";
import type { SlideDatasetTable } from "./slide-chart.tsx";
import { SlideElementView, type SlideRenderContext } from "./slide-elements.tsx";

interface SlidesExportViewProps {
  readonly deck: Slides;
  readonly datasets?: Readonly<Record<string, SlideDatasetTable>> | undefined;
  readonly assets?: Readonly<Record<string, BrandAsset>> | undefined;
  readonly slideId?: string | undefined;
}

export function SlidesExportView({
  deck,
  datasets = {},
  assets = {},
  slideId,
}: SlidesExportViewProps): ReactNode {
  const effectiveDatasets = deck.frozen?.datasets ?? datasets;
  const context: SlideRenderContext = {
    datasets: effectiveDatasets,
    assets,
    theme: deck.theme,
    frozenLabel: deck.frozen?.label ?? deck.frozen?.at,
  };
  const visible = deck.slides.filter((slide) => slide.hidden !== true);
  const selected =
    slideId === undefined ? visible : deck.slides.filter((slide) => slide.id === slideId);
  const slides = selected.length > 0 ? selected : visible.slice(0, 1);

  return (
    <div data-app="" data-slides-export="" data-ready="true" className="bg-background">
      {slides.map((slide) => {
        const sorted = [...slide.elements].sort((a, b) => (a.at.z ?? 1) - (b.at.z ?? 1));
        const bg = slide.background ?? deck.theme?.background ?? "var(--theme-card)";
        return (
          <section
            key={slide.id}
            data-slide={slide.id}
            className="relative overflow-hidden"
            style={{
              width: `${String(SLIDE_WIDTH)}px`,
              height: `${String(SLIDE_HEIGHT)}px`,
              backgroundColor: bg,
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
                <SlideElementView element={element} context={context} editingText={false} />
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
