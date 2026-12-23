"use client";

import { motion } from "motion/react";
import { radarCssVars, useRadarStable } from "./radar-context";

const LINE_HEIGHT = 1.2;

export interface RadarLabelsProps {
  /** Distance from the chart edge. Default: 24 */
  offset?: number;
  /** Font size for labels. Default: 11 */
  fontSize?: number;
  /** Enable interactive hover on labels. Default: false */
  interactive?: boolean;
  /** Additional class name */
  className?: string;
}

export function RadarLabels({
  offset = 24,
  fontSize = 11,
  interactive = false,
  className = "",
}: RadarLabelsProps) {
  const { metrics, radius, levels, getAngle, animate } = useRadarStable();

  // Label animation delay (starts after grid begins)
  const gridStagger = 0.08;
  const labelDelay = levels * gridStagger * 0.5;

  const labelRadius = radius + offset;

  return (
    <g className={className}>
      {metrics.map((metric, i) => {
        const angle = getAngle(i);
        const x = labelRadius * Math.cos(angle);
        const y = labelRadius * Math.sin(angle);
        // Local change: "\n" in a label starts a new line. Blocks above the centre grow
        // upward and blocks below grow downward, so extra lines move away from the chart.
        const lines = metric.label.split("\n");
        const sin = Math.sin(angle);
        // Local change: side labels grow outward instead of centring on their point,
        // so they do not reach back over the chart.
        const cos = Math.cos(angle);
        const anchor = cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle";
        const firstLine =
          sin < -0.3 ? -(lines.length - 1) : sin > 0.3 ? 0 : -(lines.length - 1) / 2;

        return (
          <motion.g
            animate={{ opacity: 1, x, y }}
            initial={
              animate ? { opacity: 0, x: 0, y: 0 } : { opacity: 1, x, y }
            }
            key={`label-${metric.key}`}
            transition={{
              opacity: {
                duration: 0.5,
                delay: animate ? labelDelay + i * 0.08 : 0,
              },
              x: { type: "spring", stiffness: 80, damping: 15 },
              y: { type: "spring", stiffness: 80, damping: 15 },
            }}
          >
            <text
              className={
                interactive
                  ? "cursor-pointer transition-opacity duration-150 hover:opacity-100"
                  : ""
              }
              dominantBaseline="middle"
              fontSize={fontSize}
              fontWeight={500}
              opacity={interactive ? 0.8 : 1}
              style={{ fill: radarCssVars.label }}
              textAnchor={anchor}
              x={0}
              y={0}
            >
              <title>{lines.join(" ")}</title>
              {lines.map((line, n) => (
                <tspan
                  dy={`${n === 0 ? firstLine * LINE_HEIGHT : LINE_HEIGHT}em`}
                  key={`${n}-${line}`}
                  x={0}
                >
                  {line}
                </tspan>
              ))}
            </text>
          </motion.g>
        );
      })}
    </g>
  );
}

RadarLabels.displayName = "RadarLabels";

export default RadarLabels;
