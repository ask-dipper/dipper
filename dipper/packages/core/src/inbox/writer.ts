import type { Context } from "../command.ts";
import { atLimit, bookGeneration, withWriter } from "../ai-calls/generation.ts";

export async function groupPlan(ctx: Context, data: string): Promise<string | undefined> {
  const { ledger, inboxWriter: writer } = ctx;
  if (!writer || !ledger) {
    return undefined;
  }
  return withWriter(
    ctx.libraryDir ?? ctx.repoDir,
    async () => {
      const { model } = writer;
      if (await atLimit(ctx, ledger, model)) {
        return undefined;
      }
      const answer = await writer.plan(data);
      await bookGeneration({ ctx, ledger, writer, model }, "inbox", answer);
      return answer.text;
    },
    ctx.signal,
  );
}
