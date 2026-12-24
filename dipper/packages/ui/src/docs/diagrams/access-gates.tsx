// Conceptual diagram for access.md: the three independent checks (groups, scopes, role) plus admin.
import type { ReactNode } from "react";
import { Badge, Card, DiagramCanvas, Lines } from "./primitives.tsx";

const CONNECTORS = [{ d: "M 204 104 L 220 104" }, { d: "M 416 104 L 432 104" }] as const;

const ROLES = [
  { name: "Viewer", summary: "Read & ask", y: 80, highlight: false },
  { name: "Editor", summary: "+ Build apps", y: 114, highlight: false },
  { name: "Developer", summary: "+ Build data", y: 148, highlight: true },
] as const;

function GateHeader({
  x,
  step,
  title,
  question,
  fill,
  badgeClass,
}: {
  x: number;
  step: string;
  title: string;
  question: string;
  fill: string;
  badgeClass: string;
}) {
  return (
    <>
      <circle cx={x + 20} cy="38" r="10" fill={fill} />
      <text x={x + 20} y="42" textAnchor="middle" className={`svg-badge ${badgeClass}`}>
        {step}
      </text>
      <text x={x + 38} y="42" className="svg-title-sm">
        {title}
      </text>
      <text x={x + 12} y="66" className="svg-question">
        {question}
      </text>
    </>
  );
}

function RoleGate() {
  return (
    <Card x={438} y={16} w={188} h={176}>
      <GateHeader
        x={438}
        step="3"
        title="Role"
        question="Can you change it?"
        fill="var(--theme-good-bg)"
        badgeClass="svg-badge-good"
      />
      {ROLES.map(({ name, summary, y, highlight }) => (
        <g key={name}>
          <rect
            x="450"
            y={y}
            width="164"
            height="28"
            rx="7"
            fill={highlight ? "var(--theme-good-bg)" : "var(--theme-page)"}
            stroke={highlight ? "none" : "var(--theme-border-faint)"}
          />
          <text x="460" y={y + 18} className={highlight ? "svg-role svg-badge-good" : "svg-role"}>
            {name}
          </text>
          <text
            x="604"
            y={y + 18}
            textAnchor="end"
            className={highlight ? "svg-sub-sm svg-badge-good" : "svg-sub-sm"}
          >
            {summary}
          </text>
        </g>
      ))}
    </Card>
  );
}

export function AccessGatesDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={286} label={label} connectors={CONNECTORS}>
      <Card x={14} y={16} w={190} h={176}>
        <GateHeader
          x={14}
          step="1"
          title="Groups"
          question="Can you open the app?"
          fill="var(--theme-info-bg)"
          badgeClass="svg-badge-info"
        />
        <Badge x={26} y={80} width={60} text="Finance" pill />
        <Badge x={92} y={80} width={72} text="Marketing" pill />
        <Lines x={26} y={126} lines={["Apps share with groups", "or the whole workspace."]} />
        <Lines x={26} y={164} step={16} lines={["Being in one group lets", "you open it."]} />
      </Card>

      <Card x={226} y={16} w={190} h={176}>
        <GateHeader
          x={226}
          step="2"
          title="Scopes"
          question="Can you see the value?"
          fill="var(--theme-warning-bg)"
          badgeClass="svg-badge-warn"
        />
        <Badge x={238} y={80} width={38} text="pii" tone="warn" pill />
        <Badge x={282} y={80} width={84} text="profitability" tone="warn" pill />
        <Lines x={238} y={126} lines={["Protects sensitive fields", "like emails or margins."]} />
        <Lines
          x={238}
          y={164}
          step={16}
          lines={["Without it, values show", "Restricted or [hidden]."]}
        />
      </Card>

      <RoleGate />

      <Card x={14} y={208} w={612} h={62} dashed>
        <Badge x={28} y={229} width={56} text="ADMIN" tone="accent" />
        <text x="98" y="235" className="svg-title-sm">
          A separate setting on top of any role
        </text>
        <text x="98" y="254" className="svg-sub">
          Manages people, groups, settings and cube access — builds no pipelines or metrics.
        </text>
      </Card>
    </DiagramCanvas>
  );
}
