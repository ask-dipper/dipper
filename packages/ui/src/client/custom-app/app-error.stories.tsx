import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { PageChatProvider } from "../page-chat.ts";
import { AppError, type AppErrorProps } from "./app-error.tsx";

const noop = (): void => undefined;

/** The error card where a custom app's frame would be, with the chat on the page or not. */
function Canvas({ chat, ...props }: AppErrorProps & { readonly chat: boolean }): ReactNode {
  const card = (
    <div className="flex h-[560px] flex-col border-t">
      <AppError {...props} />
    </div>
  );
  return chat ? (
    <PageChatProvider value={{ conversations: [], ask: noop, open: noop }}>{card}</PageChatProvider>
  ) : (
    card
  );
}

const meta = {
  title: "Apps/Custom app error",
  component: Canvas,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Assortment planner",
    kind: "runtime",
    message: "Cannot read properties of undefined (reading 'rows')",
    onRetry: noop,
    chat: true,
  },
} satisfies Meta<typeof Canvas>;

export default meta;
type Story = StoryObj<typeof meta>;

export const RuntimeError: Story = {};

export const WithoutChat: Story = { args: { chat: false } };

export const BuildFailed: Story = {
  args: {
    kind: "build",
    message: 'Import "recharts" isn’t in Dipper’s curated catalog for custom apps.',
  },
};

export const LongError: Story = {
  args: {
    message: `dipper.tables.find is not a function
MODULE {
  dipper: {
    dataset: fn(2) (e,t)=>g(\`dataset\`,{dataset:e,inputs:t})
    query: fn(1) e=>g(\`query\`,{query:e})
    user: { current: fn(0) ()=>g(\`user.current\`,{}) }
    navigate: fn(1) e=>g(\`navigate\`,{path:e})
    preferences: {
      get: fn(1) e=>g(\`preferences.get\`,{key:e})
      set: fn(2) (e,t)=>g(\`preferences.set\`,{key:e,value:t})
    }
    tables: {
      find: fn(3) (e,t,n)=>g(\`tables.find\`,{table:e,...t===void 0?{}:{filter:t},...n?.limit===void 0?{}:{limit:n.limit}})
      insert: fn(2) (e,t)=>g(\`tables.insert\`,{table:e,record:t})
    }
  }
}
GLOBAL undefined`,
  },
};
