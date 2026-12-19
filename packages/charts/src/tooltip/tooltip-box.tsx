"use client";

import { motion, useSpring } from "motion/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_TOOLTIP_BOX_SPRING } from "../animation.ts";
import { usePortalContainer } from "../chart-context.tsx";

export interface TooltipBoxProps {
  /** X position in pixels (relative to container) */
  readonly x: number;
  /** Y position in pixels (relative to container) */
  readonly y: number;
  /** Whether the tooltip is visible */
  readonly visible: boolean;
  /** Container ref for portal rendering */
  readonly containerRef: RefObject<HTMLDivElement | null>;
  /** Container width for flip detection */
  readonly containerWidth: number;
  /** Container height for bounds clamping */
  readonly containerHeight: number;
  /** Tooltip content */
  readonly children: ReactNode;
  /** Override top position (bypasses internal calculation) */
  readonly top?: number | ReturnType<typeof useSpring> | undefined;
  /** Half the height of the row at `y` to keep clear when flipped left over horizontal bars. */
  readonly rowClearance?: number | undefined;
}

/** Gap between a cleared row and the tooltip under or above it. */
const ROW_GAP = 6;
/** Gap between the hovered point and the tooltip. */
const OFFSET = 16;
/** Minimum inset from the container's left and right edges so tooltips never clip. */
const EDGE_MARGIN = 8;
const DEFAULT_TOOLTIP_WIDTH = 180;
const DEFAULT_TOOLTIP_HEIGHT = 80;

function resolveTop(box: {
  readonly y: number;
  readonly height: number;
  readonly containerHeight: number;
  readonly flipped: boolean;
  readonly rowClearance: number | undefined;
}): number {
  const { y, height, containerHeight, flipped, rowClearance } = box;
  if (flipped && rowClearance !== undefined) {
    const below = y + rowClearance + ROW_GAP;
    return below + height <= containerHeight
      ? below
      : Math.max(0, y - rowClearance - ROW_GAP - height);
  }
  return Math.max(OFFSET, Math.min(y - height / 2, containerHeight - height - OFFSET));
}

export function resolveTooltipLeft(
  x: number,
  width: number,
  containerWidth: number,
): { readonly left: number; readonly flipped: boolean } {
  const rightRoom = containerWidth - (x + OFFSET);
  const leftRoom = x - OFFSET;
  const flipped = width > rightRoom && leftRoom >= rightRoom;
  const raw = flipped ? x - OFFSET - width : x + OFFSET;
  const maxLeft = Math.max(EDGE_MARGIN, containerWidth - width - EDGE_MARGIN);
  return { left: Math.max(EDGE_MARGIN, Math.min(raw, maxLeft)), flipped };
}

function computeTarget(params: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly containerWidth: number;
  readonly containerHeight: number;
  readonly rowClearance: number | undefined;
}): { readonly left: number; readonly top: number; readonly flipped: boolean } {
  const { left, flipped } = resolveTooltipLeft(params.x, params.width, params.containerWidth);
  const top = resolveTop({
    y: params.y,
    height: params.height,
    containerHeight: params.containerHeight,
    flipped,
    rowClearance: params.rowClearance,
  });
  return { left, top, flipped };
}

export function TooltipBox(props: TooltipBoxProps): ReactNode {
  const container = usePortalContainer(props.containerRef);
  if (container === null || !props.visible) {
    return null;
  }
  return <TooltipBoxInner {...props} container={container} />;
}

interface MeasuredBox {
  readonly width: number;
  readonly height: number;
}

function measureBox(el: HTMLDivElement | null, fallback: MeasuredBox): MeasuredBox {
  const width = el !== null && el.offsetWidth > 0 ? el.offsetWidth : fallback.width;
  const height = el !== null && el.offsetHeight > 0 ? el.offsetHeight : fallback.height;
  return { width, height };
}

function targetForBox(props: Omit<TooltipBoxProps, "visible" | "containerRef">, box: MeasuredBox) {
  return computeTarget({
    x: props.x,
    y: props.y,
    width: box.width,
    height: box.height,
    containerWidth: props.containerWidth,
    containerHeight: props.containerHeight,
    rowClearance: props.rowClearance,
  });
}

function useTooltipBoxPosition(
  props: Omit<TooltipBoxProps, "visible" | "containerRef">,
  tooltipRef: RefObject<HTMLDivElement | null>,
) {
  const topOverride = props.top;
  const [size, setSize] = useState<MeasuredBox>({
    width: DEFAULT_TOOLTIP_WIDTH,
    height: DEFAULT_TOOLTIP_HEIGHT,
  });
  const target = targetForBox(props, size);
  const animatedLeft = useSpring(target.left, DEFAULT_TOOLTIP_BOX_SPRING);
  const animatedTop = useSpring(target.top, DEFAULT_TOOLTIP_BOX_SPRING);

  useLayoutEffect(() => {
    const measured = measureBox(tooltipRef.current, size);
    if (measured.width !== size.width || measured.height !== size.height) {
      setSize(measured);
    }
    const next = targetForBox(props, measured);
    animatedLeft.set(next.left);
    if (topOverride === undefined) {
      animatedTop.set(next.top);
    }
  }, [animatedLeft, animatedTop, props, size, tooltipRef, topOverride]);

  return { target, finalLeft: animatedLeft, finalTop: topOverride ?? animatedTop };
}

function TooltipBoxInner(
  props: Omit<TooltipBoxProps, "visible" | "containerRef"> & { readonly container: HTMLElement },
): ReactNode {
  const { container, children } = props;
  const tooltipRef = useRef<HTMLDivElement>(null);
  const { target, finalLeft, finalTop } = useTooltipBoxPosition(props, tooltipRef);
  const isFlipped = target.flipped;

  return createPortal(
    <motion.div
      animate={{ opacity: 1 }}
      className="pointer-events-none absolute z-50"
      exit={{ opacity: 0 }}
      initial={{ opacity: 0 }}
      ref={tooltipRef}
      style={{ left: finalLeft, top: finalTop }}
      transition={{ duration: 0.1 }}
    >
      <motion.div
        animate={{ scale: 1, opacity: 1, x: 0 }}
        className="min-w-[140px] overflow-hidden rounded-lg border border-chart-tooltip-border bg-chart-tooltip-background text-chart-tooltip-foreground shadow-chart-tooltip backdrop-blur-md"
        initial={{ scale: 0.85, opacity: 0, x: isFlipped ? 20 : -20 }}
        key={isFlipped ? "flipped" : "default"}
        style={{ transformOrigin: isFlipped ? "right top" : "left top" }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
      >
        {children}
      </motion.div>
    </motion.div>,
    container,
  );
}

TooltipBox.displayName = "TooltipBox";
