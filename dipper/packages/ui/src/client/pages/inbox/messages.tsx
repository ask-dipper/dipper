import { buttonOf, type InboxMessage } from "@dipper/core/browser";
import { Fragment, type ReactNode } from "react";
import { Start } from "../../components/first-steps.tsx";
import { NewsPicture } from "../../components/news-picture.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Needing } from "./needing.tsx";
import { Answer, Receipt, pendingFor, type SharedProps } from "./requests.tsx";
import { COLUMN, who } from "./model.ts";
import { Suggested } from "./suggested.tsx";

/** Tries a piece of news, as its button on Home does. One that opens Inbox is already here. */
function Try({ offer }: { readonly offer: NonNullable<InboxMessage["offer"]> }): ReactNode {
  const button = buttonOf(offer, usePageChat() !== undefined);
  if (button === undefined || ("page" in button && button.page === "/inbox")) {
    return null;
  }
  return (
    <div>
      <Start button={button} />
    </div>
  );
}

export function Shared(props: SharedProps): ReactNode {
  const { item, reader } = props;
  const pending = pendingFor(item, reader.me);
  if (item.suggestion !== undefined) {
    return <Suggested {...props} suggestion={item.suggestion} />;
  }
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
              <Fragment key={notice.id}>
                {notice.picture === undefined ? null : (
                  <NewsPicture picture={notice.picture} className="w-full max-w-[720px]" />
                )}
                <p className="text-body whitespace-pre-wrap wrap-anywhere">{notice.text}</p>
                {notice.offer === undefined ? null : <Try offer={notice.offer} />}
              </Fragment>
            ),
          )}
          {item.source === "work" ? <Needing {...props} /> : <Answer {...props} />}
        </div>
      </div>
    </>
  );
}
