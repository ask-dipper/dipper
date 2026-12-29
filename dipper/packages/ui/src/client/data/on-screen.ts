// A window on Home zooms its app out (pages/home/window.tsx), and a big screen zooms Home's grid
// and windows in (pages/home/home.tsx and panels.tsx), so a pixel of the element's own layout isn't always one on the screen.
// A pointer's place and getBoundingClientRect are in the screen's.

/** How many of the screen's pixels one of the element's own takes: 1 unless it is zoomed. */
export function screenScale(element: HTMLElement): number {
  const { width } = element.getBoundingClientRect();
  return width > 0 && element.offsetWidth > 0 ? width / element.offsetWidth : 1;
}

interface Place {
  readonly x: number;
  readonly y: number;
}
export interface OwnSpace {
  readonly width: number;
  readonly height: number;
  readonly at: (pointer: { readonly clientX: number; readonly clientY: number }) => Place;
}

/** The element's size in its own pixels, and a pointer's place in it. */
export function ownSpace(element: HTMLElement): OwnSpace {
  const scale = screenScale(element);
  const { left, top, width, height } = element.getBoundingClientRect();
  return {
    width: width / scale,
    height: height / scale,
    at: ({ clientX, clientY }) => ({
      x: (clientX - left) / scale,
      y: (clientY - top) / scale,
    }),
  };
}
