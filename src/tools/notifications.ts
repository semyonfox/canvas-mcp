import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

// canvas_list_account_notifications lives in announcements.ts

export const notificationTools = defineTools(
    {
        name: "canvas_list_activity_stream",
        description:
            "Get the raw Canvas activity feed with full item fields and read states, optionally for active courses only. " +
            "Use canvas_list_recent_changes for a summary since a date or to check for moved deadlines.",
        inputSchema: z.object({
            only_active_courses: z.boolean().optional(),
        }),
        handler: async (args, { canvas }) => {
            const stream = await canvas.collectPaginated("/api/v1/users/self/activity_stream", {
                per_page: 100,
                only_active_courses: args.only_active_courses,
            });
            return jsonResult(stream);
        },
    },
    {
        name: "canvas_get_activity_stream_summary",
        description:
            "Get a summary of the current user's activity stream, grouped by type with unread counts.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const summary = await canvas.get("/api/v1/users/self/activity_stream/summary", {});
            return jsonResult(summary);
        },
    },
    {
        name: "canvas_list_communication_channels",
        description:
            "List all communication channels (email, push, SMS) for the authenticated user. Useful for interpreting notification delivery preferences.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const channels = await canvas.collectPaginated("/api/v1/users/self/communication_channels", {
                per_page: 100,
            });
            return jsonResult(channels);
        },
    },

    {
        name: "canvas_dismiss_account_notification",
        writes: "personal",
        checkWith: "canvas_list_account_notifications",
        description: "Dismiss an account-level notification banner by ID.",
        inputSchema: z.object({
            notification_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/accounts/self/account_notifications/${args.notification_id}`,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_update_notification_preference",
        writes: "personal",
        description:
            "Update a notification preference for a specific communication channel.",
        inputSchema: z.object({
            channel_id: canvasId,
            notification: z.string().regex(/^[a-z0-9_]+$/, "Canvas notification name, e.g. new_announcement"),
            frequency: z.enum(["immediately", "daily", "weekly", "never"]),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.put(
                `/api/v1/users/self/communication_channels/${args.channel_id}/notification_preferences/${encodeURIComponent(args.notification)}`,
                { notification_preferences: { frequency: args.frequency } },
            );
            return jsonResult(result);
        },
    },
);
