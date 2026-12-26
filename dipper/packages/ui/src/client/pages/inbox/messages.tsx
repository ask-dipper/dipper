import type { ReactNode } from "react";
import { Needing } from "./needing.tsx";
import { Answer, Receipt, pendingFor, type SharedProps } from "./requests.tsx";
import { COLUMN, who } from "./model.ts";

export function Shared(props: SharedProps): ReactNode {
  const { item, reader } = props;
  const pending = pendingFor(item, reader.me);
  return (
    <>
      <div className="flex-1 overflow-y-auto px-5 py-6">
        <div className={`${COLUMN} grid gap-4`}>
          <h2 className="text-headline font-semibold wrap-anywhere">{item.subject}</h2>
          {item.source === "approval" ? (
            <p className="text-body text-fg-2">Requested by {who(item.starter, reader.me)}</p>
          ) : null}
          {item.messages.map((notice) =>
            notice.request ? (
              notice === pending ? null : (
                <Receipt key={notice.id} request={notice.request} reader={reader} />
              )
            ) : (
              <p key={notice.id} className="text-body whitespace-pre-wrap wrap-anywhere">
                {notice.text}
              </p>
            ),
          )}
          {item.source === "work" ? <Needing {...props} /> : <Answer {...props} />}
        </div>
      </div>
    </>
  );
}
