// The browser tab's icon: the bird at 16 px. A tab icon can't read the page's CSS, so this draws
// the mark with the theme's token values and sets it on the page. That keeps the icon in the
// person's accent color, with no color written outside styles.css.
import { MARK } from "./bird.tsx";

/** The mark's bounds with a little margin, so the bird fills the 16 px square. */
const VIEW_BOX = "9 8 84 84";

interface MarkColors {
  readonly accent: string;
  readonly eye: string;
  readonly pupil: string;
}

/** The mark as an SVG image URL. */
function tabIconUrl({ accent, eye, pupil }: MarkColors): string {
  const { cx, cy } = MARK.center;
  const circle = (r: number, fill: string): string =>
    `<circle cx="${String(cx)}" cy="${String(cy)}" r="${String(r)}" fill="${fill}"/>`;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEW_BOX}">`,
    `<polygon points="${MARK.beak}" fill="${accent}"/>`,
    circle(MARK.head, accent),
    circle(MARK.eye, eye),
    circle(MARK.pupil, pupil),
    "</svg>",
  ];
  return `data:image/svg+xml,${encodeURIComponent(svg.join(""))}`;
}

/** Sets the tab icon from the theme's tokens. Without the stylesheet, the tab keeps its icon. */
export function showTabIcon(): void {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string): string => style.getPropertyValue(name).trim();
  const accent = token("--theme-accent");
  if (accent === "") {
    return;
  }
  // Keep the static bird for clients that don't support SVG or data URLs.
  const link =
    document.querySelector("link[rel='icon'][type='image/svg+xml']") ??
    document.createElement("link");
  link.setAttribute("rel", "icon");
  link.setAttribute("type", "image/svg+xml");
  link.setAttribute("sizes", "any");
  link.setAttribute(
    "href",
    tabIconUrl({ accent, eye: token("--theme-bird-eye"), pupil: token("--theme-bird-pupil") }),
  );
  document.head.append(link);
}
