interface Drawing {
  readonly clientWidth: number;
  readonly clientLeft: number;
  readonly clientTop: number;
  readonly getBoundingClientRect: () => {
    readonly left: number;
    readonly top: number;
    readonly width: number;
  };
}
interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A mouse's or finger's place in a chart's own pixels. A window on Home zooms its charts out, so
 * one of those can be less than one of the screen's, which is what the pointer is measured in.
 */
export function svgPoint(
  svg: Drawing,
  pointer: { readonly clientX: number; readonly clientY: number },
): Point {
  const { left, top, width } = svg.getBoundingClientRect();
  const scale = width > 0 && svg.clientWidth > 0 ? width / svg.clientWidth : 1;
  return {
    x: (pointer.clientX - left) / scale - svg.clientLeft,
    y: (pointer.clientY - top) / scale - svg.clientTop,
  };
}
