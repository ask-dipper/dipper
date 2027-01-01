import { buttonOf, type InboxItem, type InboxMessage } from "@dipper/core/browser";
import { Fragment, type ReactNode } from "react";
import { Start } from "../../components/first-steps.tsx";
import { NewsPicture } from "../../components/news-picture.tsx";
import { usePageChat } from "../../page-chat.ts";
import { COLUMN } from "./model.ts";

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

export function Shared({ item }: { readonly item: InboxItem }): ReactNode {
  return (
    <>
      <div className="flex-1 overflow-y-auto px-5 py-6">
        <div className={`${COLUMN} grid gap-4`}>
          <h2 className="text-headline font-semibold wrap-anywhere">{item.subject}</h2>
          {item.messages.map((notice) => (
            <Fragment key={notice.id}>
              {notice.picture === undefined ? null : (
                <NewsPicture picture={notice.picture} className="w-full max-w-[720px]" />
              )}
              <p className="text-body whitespace-pre-wrap wrap-anywhere">{notice.text}</p>
              {notice.offer === undefined ? null : <Try offer={notice.offer} />}
            </Fragment>
          ))}
        </div>
      </div>
    </>
  );
}
