// What Send to Dipper sends (concept/custom-apps.md). The text is Dipper's own fixed sentence: the
// AI model follows it as the person's, and Auto reads it as their go-ahead. What the app wrote, its
// error and title, goes beside it as untrusted data.
import { MOST_ERROR_CHARACTERS, type CustomAppError } from "@dipper/agent/browser";
import type { Message } from "../page-chat.ts";

const WHAT_HAPPENED: Record<CustomAppError["failed"], string> = {
  build: "didn’t build",
  runtime: "stopped with an error",
};

export function errorMessage({ title, message, ...error }: CustomAppError): Message {
  const what = error.component === undefined ? "app" : "component";
  return {
    text: `This custom ${what} ${WHAT_HAPPENED[error.failed]}. Can you look into it and fix it?`,
    appError: {
      ...error,
      title: title.slice(0, 300),
      message: message.slice(0, MOST_ERROR_CHARACTERS),
    },
  };
}
