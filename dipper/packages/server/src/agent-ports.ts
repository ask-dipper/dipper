// What the open agent gives commands (concept/chat.md): the person's conversations, routine runs,
// app summaries, and what it knows of AI models. An admin changes the AI settings while the server
// runs, so each request reads them again, and no caller may keep what it got.
import type { Agent } from "@dipper/agent";
import type { Context } from "@dipper/core";

type Ports = Pick<Context, "summaryWriter" | "aiCatalog" | "routineRunner"> & {
  readonly conversations?: Agent["list"];
};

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
      // With no model chosen, chat is off, and so is everything that needs it.
      ...(agent.available()
        ? {
            conversations: async (email: string) => agent.list(email),
            routineRunner: agent.routineRunner,
            summaryWriter: agent.summaryWriter,
          }
        : {}),
    };
  };
}

/** The pass while chat is on. Until an admin chooses a model, it does nothing. */
export function whileOn<A extends readonly unknown[]>(
  agent: Pick<Agent, "refresh" | "available">,
  pass: (...args: A) => Promise<number>,
): (...args: A) => Promise<number> {
  return async (...args) => {
    await agent.refresh();
    return agent.available() ? pass(...args) : 0;
  };
}
