// Conceptual comparison for alerts.md and routines.md: exception emails vs. scheduled chat briefings.
import type { ReactNode } from "react";

interface CompareSpec {
  readonly x: number;
  readonly badge: string;
  readonly badgeWidth: number;
  readonly badgeFill: string;
  readonly badgeClass: string;
  readonly title: string;
  readonly summary: string;
  readonly bullets: readonly [string, string, string];
  readonly preview: ReactNode;
}

function CompareFrame(spec: CompareSpec) {
  const innerX = spec.x + 14;
  return (
    <g>
      <rect
        x={spec.x}
        y="16"
        width="298"
        height="226"
        rx="14"
        fill="var(--theme-card)"
        stroke="var(--theme-border)"
        strokeWidth="1.25"
      />
      <rect x={innerX} y="30" width={spec.badgeWidth} height="20" rx="6" fill={spec.badgeFill} />
      <text
        x={innerX + spec.badgeWidth / 2}
        y="44"
        textAnchor="middle"
        className={`svg-badge ${spec.badgeClass}`}
      >
        {spec.badge}
      </text>
      <text x={innerX + 10 + spec.badgeWidth} y="44" className="svg-title-sm">
        {spec.title}
      </text>
      <g transform={`translate(${String(innerX)}, 60)`}>
        <rect
          width="270"
          height="78"
          rx="9"
          fill="var(--theme-page)"
          stroke="var(--theme-border-faint)"
        />
        {spec.preview}
      </g>
      <text x={innerX} y="162" className="svg-question">
        {spec.summary}
      </text>
      {spec.bullets.map((line, i) => (
        <text key={line} x={innerX} y={184 + i * 20} className="svg-sub">
          {`• ${line}`}
        </text>
      ))}
    </g>
  );
}

function AlertPreview() {
  return (
    <>
      <line
        x1="12"
        y1="44"
        x2="258"
        y2="44"
        stroke="var(--theme-bad)"
        strokeWidth="1.4"
        strokeDasharray="4 3"
      />
      <text x="14" y="57" className="svg-sub-sm">
        Threshold
      </text>
      <path
        d="M 16 26 L 64 30 L 106 58 L 154 62 L 204 28 L 252 24"
        fill="none"
        stroke="var(--theme-series-1)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="106" cy="58" r="4" fill="var(--theme-bad)" />
      <text x="106" y="72" textAnchor="middle" className="svg-sub-sm">
        Emails once
      </text>
      <circle cx="204" cy="28" r="3.5" fill="var(--theme-good)" />
      <text x="210" y="20" textAnchor="middle" className="svg-sub-sm">
        Re-arms
      </text>
    </>
  );
}

function RoutinePreview() {
  return (
    <>
      <rect
        x="12"
        y="10"
        width="246"
        height="28"
        rx="6"
        fill="var(--theme-card)"
        stroke="var(--theme-border)"
      />
      <circle cx="24" cy="24" r="4" fill="var(--theme-series-1)" />
      <text x="36" y="28" className="svg-pill">
        Mon 9:00 AM · Weekly sales summary
      </text>
      <rect x="12" y="46" width="246" height="22" rx="6" fill="var(--theme-sunken)" />
      <text x="24" y="61" className="svg-sub-sm">
        Tue 9:00 AM · Nothing new (quiet run)
      </text>
    </>
  );
}

export function AlertsVsRoutinesDiagram({ label }: { label: string }): ReactNode {
  return (
    <svg
      viewBox="0 0 640 258"
      role="img"
      aria-label={label}
      className="diagram-svg"
      xmlns="http://www.w3.org/2000/svg"
    >
      <CompareFrame
        x={14}
        badge="ALERT"
        badgeWidth={54}
        badgeFill="var(--theme-warning-bg)"
        badgeClass="svg-badge-warn"
        title="Email on an exception"
        summary="Watches one number against a threshold."
        bullets={[
          "Emails you when crossed, then stays quiet",
          "Skips runs if no new data arrived",
          "Waits out your workspace’s quiet period",
        ]}
        preview={<AlertPreview />}
      />
      <CompareFrame
        x={328}
        badge="ROUTINE"
        badgeWidth={66}
        badgeFill="var(--theme-info-bg)"
        badgeClass="svg-badge-info"
        title="Scheduled chat briefing"
        summary="Runs a prompt or saved skill on a schedule."
        bullets={[
          "Posts answers in its own chat thread",
          "Optional “Nothing new” when quiet",
          "Recurring or one-time follow-up",
        ]}
        preview={<RoutinePreview />}
      />
    </svg>
  );
}
