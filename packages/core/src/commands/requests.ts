import Type from "typebox";
import { defineCommand } from "../command.ts";
import {
  Dependency,
  RequestView,
  RequestTarget,
  SendRequest,
  FulfilRequest,
  RequestPreview,
} from "../discover/request-schema.ts";
import { getRequest, previewRequest, resolveRequest, sendRequest } from "../discover/requests.ts";
import { ListingId } from "../discover/schema.ts";
import { strict } from "../strict.ts";
export const requestsCommands = [
  defineCommand({
    name: "request.preview",
    description:
      "Shows which workspace developers will receive a missing source or model request in Library. Explain the audience before sending. If no one is listed, an admin can add a developer.",
    input: Type.Object({ dependency: Dependency }, strict),
    output: RequestPreview,
    mcp: false,
    role: "viewer",
    effects: "read",
    run: async ({ dependency }, ctx) => ({ result: await previewRequest(ctx, dependency) }),
  }),
  defineCommand({
    name: "request.send",
    description:
      "Sends one in-workspace request using the audience from request.preview. Retries return the same request. Sends no email and changes no data source.",
    input: SendRequest,
    output: RequestView,
    mcp: false,
    role: "viewer",
    effects: "write",
    run: async (input, ctx) => ({ result: await sendRequest(ctx, input) }),
  }),
  defineCommand({
    name: "request.get",
    description: "Shows a dependency request to its requester or one of the invited developers.",
    input: Type.Object({ id: ListingId }, strict),
    output: RequestView,
    mcp: false,
    role: "viewer",
    effects: "read",
    run: async ({ id }, ctx) => ({ result: await getRequest(ctx, id) }),
  }),
  defineCommand({
    name: "request.fulfil",
    description:
      "Records a developer’s confirmation and evidence that the dependency is ready. This does not install anything or verify a result.",
    input: FulfilRequest,
    output: RequestView,
    mcp: false,
    role: "developer",
    effects: "write",
    run: async (input, ctx) => ({ result: await resolveRequest(ctx, input) }),
  }),
  defineCommand({
    name: "request.cancel",
    description: "Cancels your pending developer request without changing the dependency.",
    input: Type.Object(RequestTarget, strict),
    output: RequestView,
    mcp: false,
    role: "viewer",
    effects: "write",
    run: async (input, ctx) => ({ result: await resolveRequest(ctx, input) }),
  }),
];
