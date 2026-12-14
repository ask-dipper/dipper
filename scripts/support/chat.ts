// Browser requests for this tab are answered by the same agent as hosted Ask.
// Conversation history, attachments for the model and inference stay on the Mac.
import { createHash } from "node:crypto";
import {
  FileRefused,
  ImageRefused,
  ImagesNotSupported,
  type Agent,
  type SupportWorkspace,
} from "@dipper/agent";
import { Answer, NewMessage, PageContext, Speed, ThinkingLevel } from "@dipper/agent/browser";
import { failure, maskContacts, type Envelope } from "@dipper/core";
import { CommandEnvelope, Rating, WorkingNote } from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

const strict = { additionalProperties: false };
const Ask = Type.Object(
  {
    ...NewMessage.properties,
    requestId: Type.String({ minLength: 1, maxLength: 200 }),
  },
  strict,
);
type Ask = Static<typeof Ask>;
const Create = Type.Object(
  {
    model: Type.Optional(Type.String()),
    title: Type.Optional(Type.String({ maxLength: 200 })),
    thinking: Type.Optional(ThinkingLevel),
    speed: Type.Optional(Speed),
  },
  strict,
);
const Update = Type.Union([
  Type.Object({ thinking: ThinkingLevel }, strict),
  Type.Object({ speed: Speed }, strict),
]);
const done = (result: unknown = null): Envelope => ({ ok: true, result });
const unsupported = failure("invalid_input", "This action isn't available in developer chat.");

interface Chat {
  readonly agent: Agent;
  readonly post: SupportWorkspace["post"];
  readonly email: string;
  readonly check: () => Promise<void>;
  readonly jev?: boolean;
  readonly approve: (message: string, jev?: boolean, model?: string) => Promise<boolean>;
}

function pageOf(page: PageContext = {}): PageContext {
  // Keep the selected app controls and workbook context. Query strings and
  // unrelated form fields never belong in an approved developer prompt.
  const { title, app, hub, selected, inputs, workbook } = page;
  const safe = maskContacts({ title, app, hub, ...(app ? { selected, inputs, workbook } : {}) });
  return Value.Check(PageContext, safe) ? safe : {};
}

function opening(jev?: boolean, typed?: string) {
  return jev === true && typed !== undefined && typed.length <= 4000 && typed.trim() !== ""
    ? typed.trim()
    : undefined;
}

// The first successful send grants this conversation only, in this native host.
// Requests from a different page cannot grant themselves the next turn.
type Approvals = Map<string, Map<string, string>>;

function requestOf(body: Ask, jev?: boolean) {
  const { typed, page, ...rest } = body;
  return { ...rest, page: pageOf(page), original: opening(jev, typed) };
}

type Submission = ReturnType<typeof requestOf>;

// Ask the signed-in workspace only for the selected version. The native prompt
// shows the next check. The agent validates access again after approval.
async function selectedLead(chat: Chat, id: string, selection: NonNullable<Ask["working"]>) {
  const reply = await chat.post("working.resume", selection, { conversation: id });
  if (
    !Value.Check(CommandEnvelope, reply) ||
    !reply.ok ||
    !Value.Check(WorkingNote, reply.result)
  ) {
    return undefined;
  }
  const { result } = reply;
  if (selection.id !== result.id || selection.version !== result.version) {
    return undefined;
  }
  const { topic, next, date, expiresAt } = result;
  return { topic, next, date, expiresAt };
}

function previewOf(
  { images, files, text, page, node, bar, preview, withoutNote }: Submission,
  working: Awaited<ReturnType<typeof selectedLead>>,
  typed?: string,
): string {
  const attachments = images?.map(({ mimeType }) => mimeType);
  const names = files?.map(({ name }) => name);
  return JSON.stringify(
    {
      typeSafeOpeningText: typed,
      text,
      page,
      node,
      bar,
      preview,
      withoutNote,
      working,
      images: attachments,
      files: names,
    },
    null,
    2,
  );
}

async function confirmMessage(chat: Chat, id: string, submission: Submission) {
  const detail = await chat.agent.get(chat.email, id);
  if (!detail) {
    return failure("not_found", "Start a new conversation on this Mac.");
  }
  const { working, original } = submission;
  const typed = detail.history.length === 0 ? original : undefined;
  const lead = working && (await selectedLead(chat, id, working));
  if (working && !lead) {
    return failure("not_found", "Reopen the working note in your workspace chat to check access.");
  }
  const preview = previewOf(submission, lead, typed);
  return (await chat.approve(preview, typed !== undefined, detail.model))
    ? ({ ok: true, typed } as const)
    : failure("forbidden", "You cancelled this chat on your Mac.");
}

async function submit(
  chat: Chat,
  approvals: Approvals,
  id: string,
  submission: Submission,
  fingerprint: string,
): Promise<Envelope> {
  const { original: _original, ...message } = submission;
  const accepted = approvals.get(id);
  let typed: string | undefined;
  if (!accepted || message.working) {
    const confirmation = await confirmMessage(chat, id, submission);
    if (!confirmation.ok) {
      return confirmation;
    }
    typed = confirmation.typed;
  }
  await chat.check();
  await chat.agent.send(chat.email, id, { ...message, ...(typed === undefined ? {} : { typed }) });
  const receipts = accepted ?? new Map<string, string>();
  receipts.set(message.requestId, fingerprint);
  approvals.set(id, receipts);
  return done();
}

function isMessage(body: unknown): body is Ask {
  return (
    Value.Check(Ask, body) &&
    (body.text.trim() !== "" || (body.images?.length ?? 0) + (body.files?.length ?? 0) > 0)
  );
}

function sender(chat: Chat, approvals: Approvals) {
  let pending = false;
  return async (id: string, body: unknown, fromComposer: boolean): Promise<Envelope> => {
    if (!isMessage(body)) {
      return failure("invalid_input", "A message needs text, an image or a CSV file.");
    }
    const { requestId } = body;
    const submission = requestOf(body, chat.jev);
    const accepted = approvals.get(id);
    const fingerprint = createHash("sha256").update(JSON.stringify(submission)).digest("hex");
    const previous = accepted?.get(requestId);
    if (previous !== undefined) {
      return previous === fingerprint ? done() : unsupported;
    }
    if (accepted && !fromComposer) {
      return failure("forbidden", "Use Enter or Send in the Ask box to continue this Pi chat.");
    }
    if (pending) {
      return failure("conflict", "Finish the open Mac confirmation first.");
    }
    pending = true;
    try {
      return await submit(chat, approvals, id, submission, fingerprint);
    } finally {
      pending = false;
    }
  };
}

async function conversation(
  { agent, email }: Chat,
  approvals: Approvals,
  id: string,
  method: string,
  body: unknown,
): Promise<Envelope> {
  if (method === "GET") {
    const detail = await agent.get(email, id);
    return detail === undefined
      ? failure("not_found", "This conversation isn't on this Mac.")
      : done(detail);
  }
  if (method === "DELETE") {
    if (!(await agent.remove(email, id))) {
      return unsupported;
    }
    approvals.delete(id);
    return done();
  }
  if (method === "PATCH" && Value.Check(Update, body)) {
    if ("speed" in body) {
      await agent.setSpeed(email, id, body.speed);
    } else {
      await agent.setThinking(email, id, body.thinking);
    }
    return done();
  }
  return unsupported;
}

async function withdraw(
  { agent, email }: Chat,
  id: string,
  requestId: string | undefined,
): Promise<Envelope> {
  if (requestId === undefined) {
    return unsupported;
  }
  const outcome = await agent.withdraw(email, id, decodeURIComponent(requestId));
  return outcome === "withdrawn"
    ? done()
    : failure("conflict", "This message has already been read.");
}

function matched(answers: readonly Answer[], choice: string): boolean {
  const [one] = answers;
  return (
    answers.length === 1 &&
    one?.question === 0 &&
    one.picked?.length === 1 &&
    one.picked[0] === choice
  );
}

const Answers = Type.Object({ questionsId: Type.String(), answers: Type.Array(Answer) });

// Only a trusted click from the isolated script identifies the open card. For
// permissions the exact option must match the one the person clicked.
async function answerCard(
  chat: Chat,
  id: string,
  body: unknown,
  choice?: string,
): Promise<Envelope> {
  if (choice === undefined || !Value.Check(Answers, body)) {
    return failure("forbidden", "Choose an answer on the card in Ask.");
  }
  const { agent, email } = chat;
  const detail = await agent.get(email, id);
  const card = detail?.questions.find((open) => open.id === body.questionsId);
  if (!card) {
    return failure("conflict", "This question has already been answered.");
  }
  if (card.kind !== "ask" && !matched(body.answers, choice)) {
    return failure("forbidden", "Choose the displayed permission on the card.");
  }
  await chat.check();
  const result = await agent.answer(email, id, card.id, body.answers);
  return result.ok
    ? done()
    : failure(result.closed === true ? "conflict" : "invalid_input", result.message);
}

const NewRating = Type.Object(
  {
    rating: Rating,
    comment: Type.Optional(Type.String({ maxLength: 2000 })),
  },
  strict,
);

async function storeAction(chat: Chat, id: string, name: string, input: object): Promise<Envelope> {
  const reply = await chat.post(name, input, { conversation: id });
  if (!Value.Check(CommandEnvelope, reply)) {
    return unsupported;
  }
  return reply.ok ? done(reply.result) : failure("upstream", reply.error.message);
}

async function rate(chat: Chat, id: string, action: string, body: unknown): Promise<Envelope> {
  const answer = Number(/^feedback\/(\d{1,6})$/.exec(action)?.[1]);
  const detail = await chat.agent.get(chat.email, id);
  const count = detail?.history.filter((item) => item.type === "agent").length ?? 0;
  if (!(answer < count) || !Value.Check(NewRating, body)) {
    return unsupported;
  }
  return storeAction(chat, id, "__rate", { ...body, answer });
}

async function readAction(chat: Chat, id: string, action: string): Promise<Envelope> {
  const { agent, email } = chat;
  if (action === "feedback") {
    return (await agent.get(email, id)) ? storeAction(chat, id, "__feedback", {}) : unsupported;
  }
  const ref = /^images\/([^/]+)$/.exec(action)?.[1];
  if (ref !== undefined) {
    const image = await agent.image(email, id, decodeURIComponent(ref));
    return image === undefined
      ? unsupported
      : done({ mimeType: image.mimeType, base64: Buffer.from(image.bytes).toString("base64") });
  }
  return shownAnswer(chat, id, action);
}

async function shownAnswer(chat: Chat, id: string, action: string): Promise<Envelope> {
  const { agent, email } = chat;
  const call = /^answers\/([^/]+)(?:\/png)?$/.exec(action)?.[1];
  if (call === undefined) {
    return unsupported;
  }
  const item = (await agent.get(email, id))?.history.find(
    (row) => row.type === "tool_result" && row.callId === decodeURIComponent(call),
  );
  if (item?.type !== "tool_result" || item.answer === undefined) {
    return unsupported;
  }
  return action.endsWith("/png")
    ? storeAction(chat, id, "__png", { answer: item.answer })
    : done(item.answer);
}

async function control(chat: Chat, id: string, action: string): Promise<Envelope> {
  const { agent, email } = chat;
  if (action === "read") {
    await agent.read(email, id);
  } else if (action === "abort") {
    await agent.abort(email, id);
  } else {
    const requestId = /^messages\/([^/]+)\/withdraw$/.exec(action)?.[1];
    return withdraw(chat, id, requestId);
  }
  return done();
}

function actions(chat: Chat) {
  const approvals: Approvals = new Map();
  const send = sender(chat, approvals);
  return async (
    id: string,
    action: string,
    method: string,
    body: unknown,
    fromComposer: boolean,
    choice?: string,
  ): Promise<Envelope> => {
    if (action === "") {
      return conversation(chat, approvals, id, method, body);
    }
    if (method === "GET") {
      return readAction(chat, id, action);
    }
    if (method !== "POST") {
      return unsupported;
    }
    if (action === "answers" && approvals.has(id)) {
      return answerCard(chat, id, body, choice);
    }
    if (action === "messages") {
      return send(id, body, fromComposer);
    }
    if (action.startsWith("feedback/")) {
      return rate(chat, id, action, body);
    }
    return control(chat, id, action);
  };
}

async function conversations(
  { agent, email }: Chat,
  method: string,
  body: unknown,
): Promise<Envelope> {
  if (method === "GET") {
    return done(await agent.list(email));
  }
  if (method === "POST" && Value.Check(Create, body)) {
    if (
      body.model !== undefined &&
      agent.modelChoices?.some((choice) => choice.id === body.model) !== true
    ) {
      return unsupported;
    }
    return done(await agent.create(email, body));
  }
  return unsupported;
}
async function chatStatus(chat: Chat) {
  const { agent } = chat;
  const speeds = await agent.speeds(chat.email);
  return done({
    available: true,
    images: agent.seesImages(),
    ...(agent.modelChoices ? { models: agent.modelChoices } : {}),
    thinking: agent.thinking(),
    ...(speeds.length > 1 ? { speeds } : {}),
  });
}

function refusal(error: unknown): Envelope {
  if (
    error instanceof FileRefused ||
    error instanceof ImageRefused ||
    error instanceof ImagesNotSupported
  ) {
    return failure("invalid_input", error.message);
  }
  return failure(
    "forbidden",
    "Developer chat stopped. Check your support sign-in and the Mac launcher.",
  );
}

export function localChat(chat: Chat) {
  const { check } = chat;
  const act = actions(chat);
  return async (
    method: string,
    path: string,
    body: unknown = {},
    fromComposer = false,
    choice?: string,
  ): Promise<Envelope> => {
    try {
      await check();
      if (method === "GET" && path === "/api/chat") {
        return await chatStatus(chat);
      }
      if (path === "/api/chat/conversations") {
        return await conversations(chat, method, body);
      }
      const match = /^\/api\/chat\/conversations\/([^/]+)(?:\/(.+))?$/.exec(path);
      if (match?.[1] === undefined) {
        return unsupported;
      }
      return await act(
        decodeURIComponent(match[1]),
        match[2] ?? "",
        method,
        body,
        fromComposer,
        choice,
      );
    } catch (error) {
      return refusal(error);
    }
  };
}
