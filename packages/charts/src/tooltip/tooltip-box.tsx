"use client";

import { motion, useSpring } from "motion/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_TOOLTIP_BOX_SPRING } from "../animation.ts";

export interface TooltipBoxProps {
  /** X position in pixels (relative to container) */
  readonly x: number;
  /** Y position in pixels (relative to container) */
  readonly y: number;
  /** The element the tooltip is drawn in, outside the plot's own clipping. */
  readonly container: HTMLElement;
  /** Container width for flip detection */
  readonly containerWidth: number;
  /** Container height for bounds clamping */
  readonly containerHeight: number;
  /** Tooltip content */
  readonly children: ReactNode;
  /** Override top position (bypasses internal calculation) */
  readonly top?: number | undefined;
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

interface MeasuredBox {
  readonly width: number;
  readonly height: number;
}

function measureBox(el: HTMLDivElement | null, fallback: MeasuredBox): MeasuredBox {
  const width = el !== null && el.offsetWidth > 0 ? el.offsetWidth : fallback.width;
  const height = el !== null && el.offsetHeight > 0 ? el.offsetHeight : fallback.height;
  return { width, height };
}

function targetForBox(props: TooltipBoxProps, { width, height }: MeasuredBox) {
  const { y, containerHeight, rowClearance } = props;
  const { left, flipped } = resolveTooltipLeft(props.x, width, props.containerWidth);
  const top = resolveTop({ y, height, containerHeight, flipped, rowClearance });
  return { left, top, flipped };
}

function useTooltipBoxPosition(
  props: TooltipBoxProps,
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

export function TooltipBox(props: TooltipBoxProps): ReactNode {
  const { container, children } = props;
  const tooltipRef = useRef<HTMLDivElement>(null);
  const { target, finalLeft, finalTop } = useTooltipBoxPosition(props, tooltipRef);
  const isFlipped = target.flipped;

  return createPortal(
    <motion.div
      animate={{ opacity: 1 }}
      className="pointer-events-none absolute z-50"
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
