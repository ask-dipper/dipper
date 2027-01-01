import type { Context } from "../command.ts";
import { availableChat } from "./store.ts";
import { addressedToModel } from "./access.ts";
import type { InboxItem } from "./schema.ts";

export async function publicItem(context: Context, item: InboxItem): Promise<InboxItem> {
  return addressedToModel(context, item.source === "alert" ? availableChat(item) : item);
}
