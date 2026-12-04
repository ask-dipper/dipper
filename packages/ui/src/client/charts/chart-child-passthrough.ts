import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { isGradientDefComponent, isPatternDefComponent } from "./chart-defs.ts";

const CHART_CLIP_PASSTHROUGH = "__chartClipPassthrough";

function readComponentName(type: unknown): string {
  if (typeof type !== "function") {
    return "";
  }
  if ("displayName" in type && typeof type.displayName === "string" && type.displayName !== "") {
    return type.displayName;
  }
  return type.name;
}

function readProp(props: unknown, key: string): unknown {
  if (typeof props !== "object" || props === null || !(key in props)) {
    return undefined;
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(props));
  return record[key];
}

function isChartClipPassthrough(type: unknown): boolean {
  if (typeof type !== "function" || !(CHART_CLIP_PASSTHROUGH in type)) {
    return false;
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(type));
  return record[CHART_CLIP_PASSTHROUGH] === true;
}

/** Unwrap visibility wrappers so `Grid` / axes stay outside the series clip. */
function resolveChartChildElement(child: ReactElement): ReactElement {
  if (isChartClipPassthrough(child.type)) {
    const inner = readProp(child.props, "children");
    if (isValidElement(inner)) {
      return resolveChartChildElement(inner);
    }
  }
  return child;
}

/** Walk chart children, flattening React fragments. */
export function forEachChartChild(
  children: ReactNode,
  callback: (child: ReactElement, index: number) => void,
): void {
  let index = 0;
  const visit = (nodes: ReactNode): void => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement(child)) {
        return;
      }
      if (child.type === Fragment) {
        const inner = readProp(child.props, "children");
        if (isValidElement(inner) || Array.isArray(inner)) {
          visit(inner);
        }
        return;
      }
      callback(child, index);
      index += 1;
    });
  };
  visit(children);
}

const CLIP_EXCLUDED_COMPONENT_NAMES = new Set([
  "Background",
  "Grid",
  "XAxis",
  "YAxis",
  "BarXAxis",
  "BarYAxis",
  "LiveXAxis",
  "LiveYAxis",
  "RowBarAxes",
]);

const UNDERLAY_COMPONENT_NAMES = new Set(["ReferenceArea", "BarColumnTrack"]);

/** Markers render after the interaction overlay so they stay clickable. */
function isPostOverlayComponent(child: ReactElement): boolean {
  if (typeof child.type === "function") {
    const record: Record<string, unknown> = Object.fromEntries(Object.entries(child.type));
    if (record["__isChartMarkers"] === true || record["__isPostOverlay"] === true) {
      return true;
    }
  }
  const componentName = readComponentName(child.type);
  return componentName === "ChartMarkers" || componentName === "MarkerGroup";
}

/**
 * Renders above grid/axes but below series; excluded from grow-clip reveal. One with a `front`
 * prop draws with the series instead, in child order.
 */
function isUnderlayComponent(child: ReactElement): boolean {
  const componentName = readComponentName(child.type);
  return UNDERLAY_COMPONENT_NAMES.has(componentName) && readProp(child.props, "front") !== true;
}

/** Grid and axes stay visible during the series clip reveal. */
function isClipExcludedComponent(child: ReactElement): boolean {
  return CLIP_EXCLUDED_COMPONENT_NAMES.has(readComponentName(child.type));
}

/** SVG layer lists from chart shells need stable keys when rendered as arrays. */
export function renderKeyedChartLayers(children: readonly ReactElement[]): ReactElement[] {
  return children.map((child, index) =>
    cloneElement(child, { key: child.key ?? `chart-layer-${String(index)}` }),
  );
}

export interface ChartLayers {
  readonly defs: ReactElement[];
  readonly clipExcluded: ReactElement[];
  readonly underlay: ReactElement[];
  readonly preOverlay: ReactElement[];
  readonly postOverlay: ReactElement[];
}

/** Partition chart children into SVG defs, unclipped chrome, underlay, clipped plot, and overlay layers. */
export function partitionChartChildren(children: ReactNode): ChartLayers {
  const layers: ChartLayers = {
    defs: [],
    clipExcluded: [],
    underlay: [],
    preOverlay: [],
    postOverlay: [],
  };
  forEachChartChild(children, (child, index) => {
    const keyed =
      child.key !== null ? child : cloneElement(child, { key: `chart-child-${String(index)}` });
    const resolved = resolveChartChildElement(keyed);
    if (isGradientDefComponent(resolved)) {
      layers.defs.push(resolved);
    } else if (isPatternDefComponent(resolved)) {
      layers.preOverlay.push(resolved);
    } else if (isPostOverlayComponent(resolved)) {
      layers.postOverlay.push(resolved);
    } else if (isClipExcludedComponent(resolved)) {
      layers.clipExcluded.push(resolved);
    } else if (isUnderlayComponent(resolved)) {
      layers.underlay.push(resolved);
    } else {
      layers.preOverlay.push(resolved);
    }
  });
  return layers;
}
