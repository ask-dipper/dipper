"use client";

import { AnimatePresence, motion, type Transition } from "motion/react";
import { type MouseEvent, type ReactNode, type RefObject, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { twMerge } from "tailwind-merge";
import { chartCssVars, usePortalContainer } from "../chart-context.tsx";

const EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const MOVE: Transition = { type: "tween", duration: 0.24, ease: EASE };
const QUICK: Transition = { type: "tween", duration: 0.15, ease: EASE };
const STILL: Transition = { duration: 0 };
const FAN_STAGGER = 0.03;
const FAN_RADIUS = 50;
const FAN_ANGLE = 160;

export interface ChartMarker {
  readonly date: Date;
  readonly icon: ReactNode;
  readonly title: string;
  readonly description?: string | undefined;
  readonly content?: ReactNode | undefined;
  readonly color?: string | undefined;
  /** A page the marker opens in a new tab when clicked. */
  readonly href?: string | undefined;
}

export interface MarkerGroupProps {
  readonly x: number;
  readonly y: number;
  readonly markers: ChartMarker[];
  readonly size?: number | undefined;
  readonly onHover?: ((markers: ChartMarker[] | null) => void) | undefined;
  readonly containerRef?: RefObject<HTMLDivElement | null> | undefined;
  readonly marginLeft?: number | undefined;
  readonly marginTop?: number | undefined;
  readonly animate?: boolean | undefined;
  readonly reducedMotion: boolean;
  readonly lineHeight?: number | undefined;
}

const markerEntranceVariants = {
  hidden: { scale: 0.85, opacity: 0, filter: "blur(2px)" },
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
  readonly container: HTMLDivElement;
  readonly portalX: number;
  readonly portalY: number;
  readonly size: number;
  readonly shouldFan: boolean;
  readonly fannedMarkers: readonly ChartMarker[];
  readonly still: boolean;
  readonly move: Transition;
  readonly onMouseEnter: (e: MouseEvent) => void;
  readonly onMouseLeave: (e: MouseEvent) => void;
  readonly onMouseMove: (e: MouseEvent) => void;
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
      <MarkerCircleHTML
        color={marker.color}
        href={marker.href}
        icon={marker.icon}
        size={size}
        reducedMotion={still}
      />
    </motion.div>
  );
}

function MarkerFanPortal(props: MarkerFanPortalProps): ReactNode {
  const { container, portalX, portalY, size, shouldFan, fannedMarkers, still, move } = props;
  const offset = FAN_RADIUS + size / 2;
  return createPortal(
    <div
      className="absolute"
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      onMouseMove={props.onMouseMove}
      style={{
        left: portalX - offset,
        top: portalY - offset,
        width: FAN_RADIUS * 2 + size,
        height: FAN_RADIUS * 2 + size,
        zIndex: 100,
        pointerEvents: shouldFan ? "auto" : "none",
      }}
    >
      <div className="absolute" style={{ left: offset, top: offset }}>
        <AnimatePresence mode="sync">
          {shouldFan
            ? fannedMarkers.map((marker, index) => (
                <FanMarkerItem
                  index={index}
                  key={`fan-${marker.title}`}
                  marker={marker}
                  size={size}
                  still={still}
                  total={fannedMarkers.length}
                />
              ))
            : null}
        </AnimatePresence>
        <AnimatePresence>
          {shouldFan ? <FanCenterDot move={move} size={size} /> : null}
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

interface MarkerSvgBodyProps {
  readonly props: MarkerGroupProps;
  readonly size: number;
  readonly hasMultiple: boolean;
  readonly shouldFan: boolean;
  readonly isHovered: boolean;
  readonly move: Transition;
  readonly onMouseEnter: (e: MouseEvent) => void;
  readonly onMouseLeave: (e: MouseEvent) => void;
  readonly onMouseMove: (e: MouseEvent) => void;
}

function MarkerSvgBody(body: MarkerSvgBodyProps): ReactNode {
  const { props, size, hasMultiple, shouldFan, move } = body;
  const currentVariant = shouldFan ? "fanned" : "visible";
  const { x, y, markers, lineHeight = 0 } = props;
  const showStem = lineHeight > 0;
  return (
    <g transform={`translate(${String(x)}, ${String(y)})`}>
      {showStem ? (
        <MarkerStemLine
          lineHeight={lineHeight}
          opacity={body.isHovered ? 1 : 0.6}
          size={size}
          y={y}
        />
      ) : null}
      <g
        onMouseEnter={body.onMouseEnter}
        onMouseLeave={body.onMouseLeave}
        onMouseMove={body.onMouseMove}
        style={{ cursor: "pointer" }}
      >
        <motion.g
          animate={currentVariant}
          initial={props.animate === false ? currentVariant : "hidden"}
          transition={move}
          variants={markerEntranceVariants}
        >
          <rect
            fill="transparent"
            height={size * 1.5}
            width={size * 1.5}
            x={-size * 0.75}
            y={-size}
          />
          <MarkerCircle color={markers[0]?.color} icon={markers[0]?.icon} size={size} />
          <AnimatePresence>
            {hasMultiple && !shouldFan ? (
              <MarkerCountBadge count={markers.length} size={size} transition={move} />
            ) : null}
          </AnimatePresence>
        </motion.g>
      </g>
    </g>
  );
}

export function MarkerGroup(props: MarkerGroupProps): ReactNode {
  const { x, y, markers, size = 28 } = props;
  const [isHovered, setIsHovered] = useState(false);
  const emptyRef = useRef<HTMLDivElement | null>(null);
  const container = usePortalContainer(props.containerRef ?? emptyRef);
  const still = props.reducedMotion;
  const move = still ? STILL : MOVE;
  const hasMultiple = markers.length > 1;
  const shouldFan = isHovered && hasMultiple;

  const handleMouseEnter = (e: MouseEvent): void => {
    e.stopPropagation();
    setIsHovered(true);
    props.onHover?.(markers);
  };
  const handleMouseLeave = (e: MouseEvent): void => {
    e.stopPropagation();
    setIsHovered(false);
    props.onHover?.(null);
  };
  const handleMouseMove = (e: MouseEvent): void => {
    e.stopPropagation();
  };

  return (
    <>
      <MarkerSvgBody
        hasMultiple={hasMultiple}
        isHovered={isHovered}
        move={move}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onMouseMove={handleMouseMove}
        props={props}
        shouldFan={shouldFan}
        size={size}
      />
      {container !== null ? (
        <MarkerFanPortal
          container={container}
          fannedMarkers={markers}
          move={move}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onMouseMove={handleMouseMove}
          portalX={x + (props.marginLeft ?? 0)}
          portalY={y + (props.marginTop ?? 0)}
          shouldFan={shouldFan}
          size={size}
          still={still}
        />
      ) : null}
    </>
  );
}

interface MarkerCircleProps {
  readonly icon: ReactNode;
  readonly size: number;
  readonly color?: string | undefined;
  readonly href?: string | undefined;
}

const BORDER_WIDTH = 1.5;

function MarkerCircle({ icon, size, color }: MarkerCircleProps): ReactNode {
  const inset = 4;
  const fill = color !== undefined && color !== "" ? color : chartCssVars.markerBackground;
  return (
    <g>
      <circle cx={0} cy={2} fill={chartCssVars.foreground} opacity={0.15} r={size / 2} />
      <circle
        cx={0}
        cy={0}
        fill={fill}
        r={size / 2}
        stroke={chartCssVars.markerBorder}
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

function markerCircleHtmlStyle(props: MarkerCircleProps) {
  const color = props.color;
  return {
    backgroundColor: color !== undefined && color !== "" ? color : chartCssVars.markerBackground,
    border: `${String(BORDER_WIDTH)}px solid ${chartCssVars.markerBorder}`,
    fontSize: props.size * 0.5,
    color: chartCssVars.markerForeground,
    padding: 4,
    overflow: "hidden" as const,
  };
}

function MarkerCircleHTML(
  props: MarkerCircleProps & { readonly reducedMotion: boolean },
): ReactNode {
  const { icon, href, reducedMotion } = props;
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
      style={markerCircleHtmlStyle(props)}
      transition={QUICK}
      {...motionProps}
    >
      {icon}
    </motion.div>
  );
}

MarkerGroup.displayName = "MarkerGroup";
