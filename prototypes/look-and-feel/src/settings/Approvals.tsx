import { approvals, type Approval } from "@/data/workspace";
import { Button, Card } from "@/ui/primitives";
import { PanelHeader, Tag } from "./parts";

function ApprovalCard({ a }: { a: Approval }) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span>
            <Tag tone="warn">{a.kind}</Tag>
          </span>
          <h3 className="text-[15px] font-semibold tracking-tight text-fg">{a.title}</h3>
          <p className="text-[13.5px] text-fg-2">{a.detail}</p>
        </div>
        <span className="shrink-0 text-[12.5px] text-fg-3">
          {a.by} · {a.when}
        </span>
      </div>
      {a.diff && (
        <dl className="grid grid-cols-[100px_1fr] gap-x-4 gap-y-1.5 rounded-control bg-sunken px-4 py-3 text-[13px]">
          {a.diff.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-fg-3">{k}</dt>
              <dd className="text-fg">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm">
          Open in chat
        </Button>
        <Button size="sm">Decline…</Button>
        <Button variant="primary" size="sm">
          Approve
        </Button>
      </div>
    </Card>
  );
}

/** Everything waiting on a client admin. The person who asked hears back either way. */
export function ApprovalsPanel({ empty }: { empty?: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="Approvals"
        intro="New sheet data and emails to people outside Acme wait here for an admin."
      />
      {empty ? (
        <Card className="flex h-40 items-center justify-center text-[13.5px] text-fg-2">Nothing is waiting for approval.</Card>
      ) : (
        approvals.map((a) => <ApprovalCard key={a.id} a={a} />)
      )}
    </div>
  );
}
