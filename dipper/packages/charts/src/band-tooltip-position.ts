interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
interface Size {
  width: number;
  height: number;
}
const GAP = 8;
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
/** Coordinates within a plot or viewport. Test the entire painted band, not just the pointer. */
export function bandTooltipPosition(
  band: Box,
  area: Size,
  popup: Size,
): { left: number; top: number } {
  const x = clamp((band.left + band.right - popup.width) / 2, area.width - popup.width);
  const y = clamp((band.top + band.bottom - popup.height) / 2, area.height - popup.height);
  const places = [
    { left: x, top: band.top - GAP - popup.height },
    { left: x, top: band.bottom + GAP },
    { left: band.right + GAP, top: y },
    { left: band.left - GAP - popup.width, top: y },
  ];
  return (
    places.find(
      (p) =>
        p.left >= 0 &&
        p.top >= 0 &&
        p.left + popup.width <= area.width &&
        p.top + popup.height <= area.height,
    ) ?? { left: x, top: Math.max(area.height, band.bottom) + GAP }
  );
}
