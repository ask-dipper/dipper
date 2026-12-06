import type { ReactElement } from "react";

function getChartChildComponentName(child: ReactElement): string {
  if (typeof child.type !== "function") {
    return "";
  }
  if (
    "displayName" in child.type &&
    typeof child.type.displayName === "string" &&
    child.type.displayName !== ""
  ) {
    return child.type.displayName;
  }
  return child.type.name;
}

const VISX_PATTERN_COMPONENT_NAMES = new Set([
  "Lines",
  "Circles",
  "Waves",
  "Hexagons",
  "Path",
  "Pattern",
]);

/** @visx/pattern default exports use short names (e.g. `Lines`); also match *Pattern* displayNames. */
export function isPatternDefComponent(child: ReactElement): boolean {
  const name = getChartChildComponentName(child);
  return name.includes("Pattern") || VISX_PATTERN_COMPONENT_NAMES.has(name);
}

export function isGradientDefComponent(child: ReactElement): boolean {
  const name = getChartChildComponentName(child);
  return name.includes("Gradient") || name === "LinearGradient" || name === "RadialGradient";
}
