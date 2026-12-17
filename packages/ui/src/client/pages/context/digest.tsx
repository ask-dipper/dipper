import { RoutineView } from "@dipper/core/browser";
import { MessageCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useClock } from "../../data/clock.ts";
import { api, run } from "../../api.ts";
import { usePageChat } from "../../page-chat.ts";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../../data/current.ts";

const skill = "review-context";
async function digests(): Promise<RoutineView[]> {
  const routines = await api.listRoutines();
  return routines.filter((r) => r.skill === skill && r.kind === "recurring");
}

function Reminder({ item }: { item: RoutineView }) {
  const active = item.state === "active";
  const action = useAction({ again: true });
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span>
        {item.name} · {item.scheduleInWords} · {active ? "On" : "Paused"}
      </span>
      <Button
        size="sm"
        disabled={action.busy}
        variant="ghost"
        onClick={() => {
          action.run(async () => {
            await (active ? api.pauseRoutine(item.id) : api.resumeRoutine(item.id));
            reportWrote();
          });
        }}
      >
        {active ? "Turn off reminders" : "Resume reminders"}
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
function Schedule() {
  const clock = useClock(api);
  const [open, set] = useState(false);
  const action = useAction({ again: true });
  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          set(true);
        }}
      >
        Schedule a digest
      </Button>
    );
  }
  return (
    <section className="grid max-w-sm gap-2 rounded-control bg-sunken p-3 text-sm">
      <p>
        Run /review-context every Monday at 9 am ({clock?.timezone ?? "workspace time"}). Each
        report goes to your private chat and uses your workspace’s AI allowance. Checks still expire
        if you pause it.
      </p>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              await run(
                "routine.create",
                { name: "Weekly Context review", schedule: "0 9 * * 1", skill, delivery: "always" },
                RoutineView,
              );
              reportWrote();
            });
          }}
        >
          Schedule weekly
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={action.busy}
          onClick={() => {
            set(false);
          }}
        >
          Cancel
        </Button>
      </div>
      <Problem text={action.problem} />
    </section>
  );
}

export function ReviewDigest(): ReactNode {
  const chat = usePageChat();
  const read = useCurrent(chat ? digests : undefined);
  if (!chat) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button
        size="sm"
        variant="secondary"
        data-dipper-launch=""
        onClick={() => {
          chat.ask({ text: "/review-context" });
        }}
      >
        <MessageCircle /> Review in chat
      </Button>
      {read.state === "failed" && <Problem text={read.message} />}
      {read.state === "loaded" &&
        (read.value.length === 0 ? (
          <Schedule />
        ) : (
          read.value.map((r) => <Reminder key={r.id} item={r} />)
        ))}
    </div>
  );
}
