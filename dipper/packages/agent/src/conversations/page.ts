// The page the turn's sender was on as they last wrote. Another person's page is never read, since
// its title and inputs may be of an app the sender can't open (concept/chat.md#shared-chats).
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { ConversationId, DocumentReader } from "@earendil-works/pi-durable";
import { InfoDoc, PageDoc, type PageState } from "./docs.ts";

export async function pageOf(
  read: DocumentReader,
  id: ConversationId,
  person: string,
  context: PiContext,
): Promise<Readonly<PageState> | undefined> {
  const page = await read.snapshot(PageDoc, id, context);
  const whose = page?.by ?? (await read.snapshot(InfoDoc, id, context))?.owner;
  return whose === person ? page : undefined;
}
