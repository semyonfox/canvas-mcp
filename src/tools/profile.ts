import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import type { WriteLevel } from "../write-levels.js";
import { canvasId, idString } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

// changing anyone else's profile is an admin's job
async function profileLevel({ user_id }: { user_id: string }, canvas: CanvasClient): Promise<WriteLevel> {
    const me = z.looseObject({ id: idString }).safeParse(await canvas.get("/api/v1/users/self"));
    return me.success && me.data.id === user_id ? "personal" : "teaching";
}

export const profileTools = defineTools(
    {
        name: "canvas_get_my_profile",
        description: "Get the profile of the authenticated user.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const profile = await canvas.get("/api/v1/users/self/profile", {});
            return jsonResult(profile);
        },
    },
    {
        name: "canvas_get_user_profile",
        description:
            "Get the profile of a user by ID. Canvas allows this for yourself, instructors of the user's courses and admins, so a student usually gets 401 for a classmate.",
        inputSchema: z.object({
            user_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const profile = await canvas.get(`/api/v1/users/${args.user_id}/profile`, {});
            return jsonResult(profile);
        },
    },
    {
        name: "canvas_get_my_settings",
        description: "Get the settings for the authenticated user.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const settings = await canvas.get("/api/v1/users/self/settings", {});
            return jsonResult(settings);
        },
    },

    {
        name: "canvas_update_user_profile",
        writes: { from: "personal", level: profileLevel },
        checkWith: "canvas_get_user_profile",
        description: "Update a user's name, short name or bio. Your own needs an institution that lets users change it, anyone else's needs admin permissions.",
        inputSchema: z.object({
            user_id: canvasId,
            name: z.string().optional(),
            short_name: z.string().optional(),
            bio: z.string().optional(),
        }).refine(
            (a) => a.name !== undefined || a.short_name !== undefined || a.bio !== undefined,
            { message: "Provide at least one of name, short_name or bio." },
        ),
        handler: async (args, { canvas }) => {
            const { user_id, ...fields } = args;
            const result = await canvas.put(`/api/v1/users/${user_id}`, { user: fields });
            return jsonResult(result);
        },
    },
    {
        name: "canvas_update_my_settings",
        writes: "personal",
        checkWith: "canvas_get_my_settings",
        description: "Update the authenticated user's own Canvas settings.",
        inputSchema: z.object({
            manual_mark_as_read: z.boolean().optional(),
            collapse_global_nav: z.boolean().optional(),
        }).refine(
            (a) => a.manual_mark_as_read !== undefined || a.collapse_global_nav !== undefined,
            { message: "Provide at least one of manual_mark_as_read or collapse_global_nav." },
        ),
        handler: async (args, { canvas }) => {
            const result = await canvas.put("/api/v1/users/self/settings", args);
            return jsonResult(result);
        },
    },
    {
        name: "canvas_create_user",
        writes: "teaching",
        staff: true,
        description: "Create a new user in an account. Requires admin permissions.",
        inputSchema: z.object({
            account_id: canvasId,
            name: z.string(),
            login_id: z.string(),
        }),
        handler: async (args, { canvas }) => {
            const { account_id, ...fields } = args;
            const result = await canvas.post(`/api/v1/accounts/${account_id}/users`, {
                user: { name: fields.name },
                pseudonym: { unique_id: fields.login_id },
            });
            return jsonResult(result);
        },
    },
);
