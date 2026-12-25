// What the open agent gives commands (concept/chat.md): people's conversations, routine runs,
// app summaries, and what it knows of AI models. An admin changes the AI settings while the server
// runs, so each request reads them again, and no caller may keep what it got.
import type { Agent } from "@dipper/agent";
import type { Context } from "@dipper/core";

type Ports = Pick<
  Context,
  "quickWriter" | "summaryWriter" | "aiCatalog" | "routineRunner" | "conversations"
>;

export type AgentPorts = () => Promise<Ports>;

export function portsOf(agent: Agent | undefined): AgentPorts {
  return async () => {
    if (agent === undefined) {
      return {};
    }
    await agent.refresh();
    const { aiCatalog } = agent;
    return {
      ...(aiCatalog === undefined ? {} : { aiCatalog }),
      // An open conversation can still be read or stopped while chat is off.
      conversations: agent,
      ...(agent.available()
        ? {
            routineRunner: agent.routineRunner,
            quickWriter: agent.quickWriter,
            summaryWriter: agent.summaryWriter,
          }
        : {}),
    };
  };
}
