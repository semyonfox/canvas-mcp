import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

const groupsSchema = z.array(z.object({
    id: canvasId,
    name: z.string(),
    course_id: canvasId.nullish().transform((id) => id ?? null),
    members_count: z.number().int().nonnegative(),
}));

const membersSchema = z.array(z.object({
    id: canvasId,
    name: z.string(),
}));

export const groupTools = defineTools(
    {
        name: "canvas_list_my_groups",
        description:
            "List your project teams and study groups, with member names and IDs if include_members is true. " +
            "Use canvas_list_sections for course sections.",
        inputSchema: z.object({
            include_members: z.boolean().default(false),
        }),
        handler: async (args, { canvas }) => {
            const groups = groupsSchema.parse(await canvas.collectPaginated("/api/v1/users/self/groups", { per_page: 100 }));
            if (!args.include_members) return jsonResult(groups);

            const rows = await Promise.all(groups.map(async (group) => {
                try {
                    const users = await canvas.collectPaginated(`/api/v1/groups/${group.id}/users`, { per_page: 100 });
                    return { ...group, members: membersSchema.parse(users) };
                } catch {
                    return { ...group, members_error: "Could not load group members." };
                }
            }));
            return jsonResult(rows);
        },
    },
);
