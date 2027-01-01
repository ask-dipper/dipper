import type { Context } from "../command.ts";
import { availableChat } from "./store.ts";
import { withWork } from "./notice.ts";
import { addressedToModel } from "./access.ts";
import type { InboxItem } from "./schema.ts";

export async function publicItem(context: Context, item: InboxItem): Promise<InboxItem> {
  return addressedToModel(context, await rendered(context, item));
}

async function rendered(context: Context, item: InboxItem): Promise<InboxItem> {
  if (item.source === "alert") {
    return availableChat(item);
  }
  return item.source === "work" ? withWork(context.work, item) : item;
}
