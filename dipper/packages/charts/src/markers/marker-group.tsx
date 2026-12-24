"use client";

import { AnimatePresence, motion, type Transition } from "motion/react";
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { twMerge } from "tailwind-merge";
import { chartCssVars, useChartStable, usePortalContainer } from "../chart-context.tsx";

const EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const MOVE: Transition = { type: "tween", duration: 0.24, ease: EASE };
const QUICK: Transition = { type: "tween", duration: 0.15, ease: EASE };
const STILL: Transition = { duration: 0 };
const FAN_STAGGER = 0.03;
const FAN_RADIUS = 50;
const FAN_ANGLE = 160;

export interface ChartMarker {
  readonly id: string;
  readonly date: Date;
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  /** A page the marker opens in a new tab when clicked. */
  readonly href?: string | undefined;
}

interface MarkerGroupProps {
  readonly x: number;
  readonly y: number;
  readonly markers: readonly ChartMarker[];
  readonly size: number;
  readonly onHover: (hovered: boolean) => void;
  readonly reducedMotion: boolean;
  /** Draws the marker up while the reader inspects its row or one close by. */
  readonly near?: boolean | undefined;
}

const markerVariants = {
  visible: { scale: 1, opacity: 1, filter: "blur(0px)" },
  fanned: { scale: 0.6, opacity: 0, filter: "blur(2px)" },
};

function getCirclePosition(
  index: number,
  total: number,
): { readonly x: number; readonly y: number } {
  const startAngle = 90 + FAN_ANGLE / 2;
  const angleStep = total > 1 ? FAN_ANGLE / (total - 1) : 0;
  const radians = ((startAngle - index * angleStep) * Math.PI) / 180;
  return { x: Math.cos(radians) * FAN_RADIUS, y: Math.sin(radians) * FAN_RADIUS };
}

function MarkerCountBadge({
  count,
  size,
  transition,
}: {
  readonly count: number;
  readonly size: number;
  readonly transition: Transition;
}): ReactNode {
  return (
    <motion.g
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0, opacity: 0 }}
      initial={{ scale: 0, opacity: 0 }}
      transition={transition}
    >
      <circle
        cx={size / 2 + 2}
        cy={-size / 2 - 2}
        r={9}
        style={{ fill: chartCssVars.badgeBackground }}
      />
      <text
        dominantBaseline="central"
        fontSize={11}
        fontWeight={600}
        style={{ fill: chartCssVars.badgeForeground }}
        textAnchor="middle"
        x={size / 2 + 2}
        y={-size / 2 - 2}
      >
        {count}
      </text>
    </motion.g>
  );
}

interface MarkerFanPortalProps {
  readonly fan: RefObject<HTMLDivElement | null>;
  readonly group: MarkerGroupProps;
  readonly open: boolean;
  readonly onMouseEnter: (e: MouseEvent) => void;
  readonly onMouseLeave: (e: MouseEvent) => void;
  readonly onMouseMove: (e: MouseEvent) => void;
  readonly onTouchStart: (e: TouchEvent) => void;
  readonly onTouchMove: (e: TouchEvent) => void;
  readonly onTouchEnd: (e: TouchEvent) => void;
}

function FanCenterDot({
  size,
  move,
}: {
  readonly size: number;
  readonly move: Transition;
}): ReactNode {
  return (
    <motion.div
      animate={{ scale: 1, opacity: 0.5 }}
      className="absolute"
      exit={{ scale: 0, opacity: 0 }}
      initial={{ scale: 0, opacity: 0 }}
      style={{
        width: size * 0.5,
        height: size * 0.5,
        left: -size * 0.25,
        top: -size * 0.25,
      }}
      transition={move}
    >
      <div
        className="h-full w-full rounded-full"
        style={{ backgroundColor: chartCssVars.markerBorder }}
      />
    </motion.div>
  );
}

function FanMarkerItem({
  marker,
  index,
  total,
  size,
  still,
}: {
  readonly marker: ChartMarker;
  readonly index: number;
  readonly total: number;
  readonly size: number;
  readonly still: boolean;
}): ReactNode {
  const position = getCirclePosition(index, total);
  return (
    <motion.div
      animate={{ x: position.x, y: position.y, scale: 1, opacity: 1 }}
      className="absolute"
      exit={{ x: 0, y: 0, scale: 0, opacity: 0 }}
      initial={{ x: 0, y: 0, scale: 0, opacity: 0 }}
      style={{ width: size, height: size, left: -size / 2, top: -size / 2 }}
      transition={still ? STILL : { ...MOVE, delay: index * FAN_STAGGER }}
    >
      <MarkerCircleHTML href={marker.href} icon={marker.icon} size={size} reducedMotion={still} />
    </motion.div>
  );
}

function MarkerFanPortal({ fan, group, open, ...hover }: MarkerFanPortalProps): ReactNode {
  const { containerRef, margin } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null) {
    return null;
  }
  const { x, y, size, markers, reducedMotion } = group;
  const offset = FAN_RADIUS + size / 2;
  return createPortal(
    <div
      className="absolute"
      ref={fan}
      {...hover}
      style={{
        left: x + margin.left - offset,
        top: y + margin.top - offset,
        width: FAN_RADIUS * 2 + size,
        height: FAN_RADIUS * 2 + size,
        zIndex: 100,
        pointerEvents: open ? "auto" : "none",
      }}
    >
      <div className="absolute" style={{ left: offset, top: offset }}>
        <AnimatePresence mode="sync">
          {open
            ? markers.map((marker, index) => (
                <FanMarkerItem
                  index={index}
                  key={marker.id}
                  marker={marker}
                  size={size}
                  still={reducedMotion}
                  total={markers.length}
                />
              ))
            : null}
        </AnimatePresence>
        <AnimatePresence>
          {open ? <FanCenterDot move={reducedMotion ? STILL : MOVE} size={size} /> : null}
        </AnimatePresence>
      </div>
    </div>,
    container,
  );
}

function MarkerStemLine({
  size,
  lineHeight,
  y,
  opacity,
}: {
  readonly size: number;
  readonly lineHeight: number;
  readonly y: number;
  readonly opacity: number;
}): ReactNode {
  return (
    <motion.line
      animate={{ strokeOpacity: opacity }}
      initial={{ strokeOpacity: 0.6 }}
      stroke={chartCssVars.markerBorder}
      strokeDasharray="4,4"
      strokeLinecap="round"
      strokeWidth={1}
      style={{ pointerEvents: "none" }}
      transition={QUICK}
      x1={0}
      x2={0}
      y1={size / 2 + 4}
      y2={lineHeight + Math.abs(y)}
    />
  );
}

const keepTouch = (event: TouchEvent): void => {
  event.stopPropagation();
};

/**
 * Opens while the pointer is on the icon or its fan, which own it until it returns to the plot.
 * A tap on the icon opens it too, until the next touch anywhere else.
 */
function useMarkerHover(onHover: (hovered: boolean) => void) {
  const [hovered, setHovered] = useState(false);
  const [tapped, setTapped] = useState(false);
  const icon = useRef<SVGGElement>(null);
  const fan = useRef<HTMLDivElement>(null);
  const set = (open: boolean): void => {
    setHovered(open);
    onHover(open);
  };
  const close = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    close.current = () => {
      setTapped(false);
      set(false);
    };
  });
  useEffect(() => {
    if (!tapped) {
      return undefined;
    }
    const leave = ({ target }: PointerEvent): void => {
      const inside = [icon, fan].some(
        ({ current }) => target instanceof Node && current?.contains(target) === true,
      );
      if (!inside) {
        close.current();
      }
    };
    document.addEventListener("pointerdown", leave, true);
    return () => {
      document.removeEventListener("pointerdown", leave, true);
    };
  }, [tapped]);
  const handlers = {
    onMouseEnter: (event: MouseEvent) => {
      event.stopPropagation();
      set(true);
    },
    onMouseLeave: (event: MouseEvent) => {
      event.stopPropagation();
      set(false);
    },
    onMouseMove: (event: MouseEvent) => {
      event.stopPropagation();
    },
    // The plot under the marker would inspect its own row, then clear it as the finger lifts.
    onTouchStart: keepTouch,
    onTouchMove: keepTouch,
    onTouchEnd: keepTouch,
  };
  const onTap = (event: TouchEvent): void => {
    event.stopPropagation();
    // The browser would follow with a mouse that enters and may leave at once.
    event.preventDefault();
    setTapped(true);
    set(true);
  };
  return { hovered, handlers, onTap, icon, fan };
}

/** The icon, with a count when it holds several markers, which its fan takes the place of. */
function MarkerIcon({
  group,
  fanned,
}: {
  readonly group: MarkerGroupProps;
  readonly fanned: boolean;
}): ReactNode {
  const { markers, size, reducedMotion, near = false } = group;
  const move = reducedMotion ? STILL : MOVE;
  return (
    <motion.g
      animate={fanned ? "fanned" : "visible"}
      initial="visible"
      transition={move}
      variants={markerVariants}
    >
      <rect fill="transparent" height={size * 1.5} width={size * 1.5} x={-size * 0.75} y={-size} />
      <MarkerCircle icon={markers[0]?.icon} near={near} size={size} />
      <AnimatePresence>
        {markers.length > 1 && !fanned ? (
          <MarkerCountBadge count={markers.length} size={size} transition={move} />
        ) : null}
      </AnimatePresence>
    </motion.g>
  );
}

/** A marker above a bucket. A group can fan out over the plot on hover. */
export function MarkerGroup(props: MarkerGroupProps): ReactNode {
  const { x, y, markers, size, onHover, near } = props;
  const { innerHeight } = useChartStable();
  const { hovered, handlers, onTap, icon, fan } = useMarkerHover(onHover);
  const grouped = markers.length > 1;
  const fanned = hovered && grouped;
  return (
    <>
      <g transform={`translate(${String(x)}, ${String(y)})`}>
        {innerHeight > 0 ? (
          <MarkerStemLine
            lineHeight={innerHeight}
            opacity={hovered || near === true ? 1 : 0.6}
            size={size}
            y={y}
          />
        ) : null}
        <g {...handlers} onTouchEnd={onTap} ref={icon} style={{ cursor: "pointer" }}>
          <MarkerIcon fanned={fanned} group={props} />
        </g>
      </g>
      {grouped ? <MarkerFanPortal fan={fan} group={props} open={fanned} {...handlers} /> : null}
    </>
  );
}

interface MarkerCircleProps {
  readonly icon: ReactNode;
  readonly size: number;
}

const BORDER_WIDTH = 1.5;

function MarkerCircle({
  icon,
  size,
  near,
}: MarkerCircleProps & { readonly near: boolean }): ReactNode {
  const inset = 4;
  return (
    <g>
      <circle cx={0} cy={2} fill={chartCssVars.foreground} opacity={0.15} r={size / 2} />
      <circle
        cx={0}
        cy={0}
        fill={chartCssVars.markerBackground}
        r={size / 2}
        stroke={near ? chartCssVars.markerForeground : chartCssVars.markerBorder}
        strokeWidth={BORDER_WIDTH}
      />
      <foreignObject
        height={size - inset * 2}
        width={size - inset * 2}
        x={-size / 2 + inset}
        y={-size / 2 + inset}
      >
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: chartCssVars.markerForeground,
            fontSize: size * 0.5,
            overflow: "hidden",
            borderRadius: "50%",
          }}
        >
          {icon}
        </div>
      </foreignObject>
    </g>
  );
}

function MarkerCircleHTML(
  props: MarkerCircleProps & {
    readonly reducedMotion: boolean;
    readonly href?: string | undefined;
  },
): ReactNode {
  const { icon, size, href, reducedMotion } = props;
  const hasAction = href !== undefined && href !== "";
  const handleClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (hasAction) {
      window.open(href, "_blank", "noopener,noreferrer");
    }
  };
  const motionProps =
    hasAction && !reducedMotion ? { whileHover: { scale: 1.15 }, whileTap: { scale: 0.95 } } : {};

  return (
    <motion.div
      className={twMerge(
        "relative flex h-full w-full items-center justify-center rounded-full shadow-card",
        hasAction && "cursor-pointer transition-shadow hover:shadow-pop",
      )}
      onClick={hasAction ? handleClick : undefined}
      style={{
        backgroundColor: chartCssVars.markerBackground,
        border: `${String(BORDER_WIDTH)}px solid ${chartCssVars.markerBorder}`,
        fontSize: size * 0.5,
        color: chartCssVars.markerForeground,
        padding: 4,
        overflow: "hidden",
      }}
      transition={QUICK}
      {...motionProps}
    >
      {icon}
    </motion.div>
  );
}

MarkerGroup.displayName = "MarkerGroup";
