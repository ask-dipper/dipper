// Independent of the docked inspector. Keep the title within reach when the window shrinks.
import { ArrowUp, GripHorizontal, Minus, Maximize2, X } from "lucide-react";
import { type ReactNode, useRef, useState, useEffect } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Bird } from "../../brand/bird.tsx";
import type { RangeContext } from "./inspector.tsx";
import { bounds } from "./ranges.ts";

import type { PlanProps } from "./plan.ts";
import { respond, confirmEdit, type Reply } from "./commands.ts";
interface AskProps {
  open: boolean;
  plan: PlanProps;
  ctx: RangeContext;
  text: string;
  close: () => void;
  inspected: boolean;
}
export function FloatingAsk({ ctx, text, plan, open, close, inspected }: AskProps): ReactNode {
  const [collapsed, collapse] = useState(false);
  const [position, move] = useState<{ left: number; top: number }>();
  const drag = useRef<{ x: number; y: number }>(null);
  const panel = useRef<HTMLElement>(null);

  const width = collapsed ? 208 : 358;
  const right = inspected ? 310 : 16;
  const left = position ? `${String(position.left)}px` : `calc(100vw - ${String(width + right)}px)`;
  const top = position ? `${String(position.top)}px` : "auto";
  return (
    <aside
      hidden={!open}
      ref={panel}
      aria-label="Ask Dipper"
      className="fixed z-40 flex max-h-[calc(100dvh-80px)] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-card border bg-card text-sm shadow-panel"
      style={{
        width,
        height: collapsed ? "auto" : "min(422px,calc(100dvh - 80px))",
        display: open ? "flex" : "none",
        left: `clamp(12px,${left},100vw - ${String(width + 12)}px)`,
        top: position ? `clamp(12px,${top},100dvh - min(434px,100dvh - 68px))` : top,
        bottom: position ? "auto" : 52,
      }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b px-2">
        <div
          className="flex h-11 min-w-0 flex-1 cursor-grab touch-none items-center gap-2 pl-1 font-semibold select-none active:cursor-grabbing"
          title="Drag to move Ask"
          onPointerDown={(e) => {
            const box = panel.current?.getBoundingClientRect();
            if (!box) {
              return;
            }
            drag.current = { x: e.clientX - box.left, y: e.clientY - box.top };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!drag.current || !panel.current) {
              return;
            }
            const box = panel.current.getBoundingClientRect();
            move({
              left: Math.max(
                12,
                Math.min(window.innerWidth - box.width - 12, e.clientX - drag.current.x),
              ),
              top: Math.max(
                12,
                Math.min(window.innerHeight - box.height - 12, e.clientY - drag.current.y),
              ),
            });
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          <Bird size={22} />
          Ask Dipper
          <GripHorizontal size={16} className="ml-auto text-fg-3" />
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={collapsed ? "Expand Ask" : "Minimize Ask"}
          onClick={() => {
            collapse(!collapsed);
            if (collapsed) {
              move(undefined);
            }
          }}
        >
          {collapsed ? <Maximize2 /> : <Minus />}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close Ask" onClick={close}>
          <X />
        </Button>
      </div>
      <Conversation ctx={ctx} plan={plan} text={text} hidden={collapsed} />
    </aside>
  );
}
interface Turn {
  question: string;
  response: Reply;
  ref: string;
}
function Conversation({
  ctx,
  plan,
  text,
  hidden,
}: Pick<AskProps, "ctx" | "plan" | "text"> & { hidden: boolean }) {
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const log = useRef<HTMLDivElement>(null);
  const address = `${ctx.sheet.name}!${bounds(ctx.selected)}`;
  useEffect(() => {
    if (log.current) {
      log.current.scrollTop = log.current.scrollHeight;
    }
  }, [turns, hidden]);
  function send() {
    const question = draft.trim();
    if (!question) {
      return;
    }
    const response = respond(question, ctx, plan);
    const ref = response.command ? `${response.command.sheet}!${response.command.ref}` : address;
    setTurns((list) => [...list.map(cancelPreview), { question, response, ref }]);
    setDraft("");
  }
  function finish(turn: Turn, apply: boolean) {
    const next = apply
      ? { ...turn, response: confirmEdit(turn.response, ctx, plan) }
      : cancelPreview(turn);
    setTurns((list) => list.map((item) => (item === turn ? next : item)));
  }
  return (
    <div className={hidden ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
      <div role="log" ref={log} className="min-h-0 flex-1 space-y-4 overflow-auto px-4 py-3">
        {!turns.length && (
          <div className="space-y-3">
            <p className="text-xs text-fg-3">Local preview · Sample replies</p>
            <p>Ask about your selection or describe a change to the workbook.</p>
            <div className="space-y-1.5 text-chart-body text-fg-2">
              {["Explain this cell", "What uses this?", "Set January growth to 8%"].map(
                (prompt) => (
                  <button
                    type="button"
                    key={prompt}
                    onClick={() => {
                      setDraft(prompt);
                    }}
                    className="block rounded-control border px-2.5 py-1.5 text-left hover:bg-hover"
                  >
                    {prompt}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {turns.map((turn, index) => {
          const { question, response, ref } = turn;
          return (
            <div key={index} className="space-y-2">
              <p className="ml-auto w-fit max-w-[92%] rounded-control bg-sunken px-3 py-2 wrap-anywhere">
                {question}
              </p>
              {response.command && (
                <button
                  type="button"
                  className="font-medium text-info hover:underline"
                  onClick={() => {
                    ctx.pick(ref);
                  }}
                >
                  {ref}
                </button>
              )}
              <p className="text-chart-body whitespace-pre-wrap wrap-anywhere">{response.body}</p>
              {response.preview && (
                <div className="space-y-2 rounded-control border p-2.5">
                  <p className="wrap-anywhere">
                    <span className="text-fg-3">{response.preview.before}</span> →{" "}
                    <strong>{response.preview.after}</strong>
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        finish(turn, true);
                      }}
                    >
                      Apply
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        finish(turn, false);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
              {response.command && (
                <details className="text-xs text-fg-3">
                  <summary className="cursor-pointer">{response.command.name}</summary>
                  <code className="block pt-1 whitespace-pre-wrap wrap-anywhere">
                    {JSON.stringify(response.command, null, 2)}
                  </code>
                </details>
              )}
            </div>
          );
        })}
      </div>
      <form
        className="m-3 mt-1 shrink-0 rounded-card border p-2 focus-within:border-water-deep"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="mb-1 flex items-center gap-2 px-1 text-xs text-fg-2">
          <span className="font-medium text-info">{address}</span>
          <span className="truncate">
            {ctx.current?.name ?? (ctx.selected.length === 1 ? text : "")}
          </span>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            aria-label="Ask about this workbook"
            rows={2}
            className="min-w-0 flex-1 resize-none px-1 py-1 outline-none"
            placeholder="Ask Dipper…"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <Button size="icon-sm" type="submit" disabled={!draft.trim()} aria-label="Send message">
            <ArrowUp />
          </Button>
        </div>
      </form>
    </div>
  );
}
function cancelPreview(turn: Turn): Turn {
  return turn.response.preview ? { ...turn, response: { body: "Change cancelled." } } : turn;
}
