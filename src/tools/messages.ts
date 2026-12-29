import { z } from "zod";
import { canvasId, canvasRecipient } from "./canvas-id.js";
import { defineTools, jsonResult, type WriteRule } from "./types.js";

// a recipient such as course_5 or section_7_students is a whole class, while course_5_teachers is its staff
const WHOLE_CLASS = /^(course|section)_(?!\d+_(teachers|tas)$)/;

const messageWrites: WriteRule<{ recipients?: string[] | undefined }> = {
    from: "coursework",
    level: ({ recipients = [] }) => recipients.some((code) => WHOLE_CLASS.test(code)) ? "teaching" : "coursework",
};

export const messageTools = defineTools(
    {
        name: "canvas_list_conversations",
        description:
            "List conversations (inbox) for the authenticated user. Optionally filter by scope (unread, starred, archived, sent) and filter[].",
        inputSchema: z.object({
            scope: z.enum(["unread", "starred", "archived", "sent"]).optional(),
            filter: z.array(z.string()).optional(),
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const conversations = await canvas.collectPaginated("/api/v1/conversations", {
                per_page: 100,
                scope: args.scope,
                filter: args.filter,
                include: args.include,
            });
            return jsonResult(conversations);
        },
    },
    {
        name: "canvas_get_conversation",
        description:
            "Get full details for a conversation without marking it read. Canvas otherwise marks a fetched conversation read by default.",
        inputSchema: z.object({
            conversation_id: canvasId,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const conversation = await canvas.get(`/api/v1/conversations/${args.conversation_id}`, {
                auto_mark_as_read: false,
                include: args.include,
            });
            return jsonResult(conversation);
        },
    },
    {
        name: "canvas_get_unread_count",
        description: "Get the number of unread conversations in the authenticated user's inbox.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const result = await canvas.get("/api/v1/conversations/unread_count", {});
            return jsonResult(result);
        },
    },
    {
        name: "canvas_mark_conversation_read",
        writes: "personal",
        checkWith: "canvas_get_conversation",
        description:
            "Mark a conversation as read (or set another workflow_state). Safe self-state toggle only.",
        inputSchema: z.object({
            conversation_id: canvasId,
            workflow_state: z.enum(["read", "unread", "archived"]).optional(),
        }),
        handler: async (args, { canvas }) => {
            const state = args.workflow_state ?? "read";
            const result = await canvas.put(`/api/v1/conversations/${args.conversation_id}`, {
                conversation: { workflow_state: state },
            });
            return jsonResult(result);
        },
    },

    {
        name: "canvas_send_conversation",
        writes: messageWrites,
        checkWith: "canvas_list_conversations with scope=sent",
        description: "Send a new conversation (message) to one or more recipients.",
        inputSchema: z.object({
            recipients: z.array(canvasRecipient),
            subject: z.string().optional(),
            body: z.string(),
            context_code: z.string().optional(),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.post("/api/v1/conversations", {
                recipients: args.recipients,
                body: args.body,
                ...(args.subject ? { subject: args.subject } : {}),
                ...(args.context_code ? { context_code: args.context_code } : {}),
            });
            return jsonResult(result);
        },
    },
    {
        name: "canvas_reply_to_conversation",
        writes: messageWrites,
        checkWith: "canvas_get_conversation",
        description: "Add a reply message to an existing conversation.",
        inputSchema: z.object({
            conversation_id: canvasId,
            body: z.string(),
            recipients: z.array(canvasRecipient).optional(),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.post(
                `/api/v1/conversations/${args.conversation_id}/add_message`,
                {
                    body: args.body,
                    recipients: args.recipients,
                },
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_send_bulk_messages",
        writes: messageWrites,
        checkWith: "canvas_list_conversations with scope=sent",
        description: "Send a message to many recipients at once, each in their own private conversation, flagged as automated so it sets off no auto-replies. For an ordinary message use canvas_send_conversation.",
        inputSchema: z.object({
            recipients: z.array(canvasRecipient),
            subject: z.string().optional(),
            body: z.string(),
            context_code: z.string().optional(),
            bulk_message: z.boolean().optional(),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.post("/api/v1/conversations", {
                recipients: args.recipients,
                body: args.body,
                bulk_message: args.bulk_message ?? true,
                ...(args.subject ? { subject: args.subject } : {}),
                ...(args.context_code ? { context_code: args.context_code } : {}),
            });
            return jsonResult(result);
        },
    },
    {
        name: "canvas_delete_conversation",
        writes: "personal",
        checkWith: "canvas_list_conversations",
        description: "Delete a conversation from your own inbox. Other participants keep their copy.",
        inputSchema: z.object({
            conversation_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(`/api/v1/conversations/${args.conversation_id}`);
            return jsonResult(result);
        },
    },
);
