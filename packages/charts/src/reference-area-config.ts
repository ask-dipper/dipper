import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { normalizeYAxisId } from "./y-axis-scales.ts";

export interface ReferenceAreaConfig {
  readonly yAxisId: string;
  readonly y1?: number | undefined;
  readonly y2?: number | undefined;
  readonly axisLabelColor?: string | undefined;
}

function getChildComponentName(child: ReactElement): string {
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

function readReferenceAreaConfig(props: unknown): ReferenceAreaConfig | null {
  if (typeof props !== "object" || props === null) {
    return null;
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(props));
  const rawYAxisId = record["yAxisId"];
  const yAxisId =
    typeof rawYAxisId === "string" || typeof rawYAxisId === "number" ? rawYAxisId : undefined;
  const y1 = typeof record["y1"] === "number" ? record["y1"] : undefined;
  const y2 = typeof record["y2"] === "number" ? record["y2"] : undefined;
  const axisLabelColor =
    typeof record["axisLabelColor"] === "string" ? record["axisLabelColor"] : undefined;
  return { yAxisId: normalizeYAxisId(yAxisId), y1, y2, axisLabelColor };
}

function readChildrenProp(props: unknown): ReactNode {
  if (typeof props !== "object" || props === null || !("children" in props)) {
    return null;
  }
  const { children } = props;
  return isValidElement(children) || Array.isArray(children) ? children : null;
}

/** Collect {@link ReferenceArea} props from chart children for axis label styling. */
export function extractReferenceAreaConfigs(children: ReactNode): ReferenceAreaConfig[] {
  const configs: ReferenceAreaConfig[] = [];
  const visit = (node: ReactNode): void => {
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) {
        return;
      }
      if (getChildComponentName(child) === "ReferenceArea") {
        const config = readReferenceAreaConfig(child.props);
        if (config !== null) {
          configs.push(config);
        }
        return;
      }
      const nested = readChildrenProp(child.props);
      if (nested !== null) {
        visit(nested);
      }
    });
  };
  visit(children);
  return configs;
}
