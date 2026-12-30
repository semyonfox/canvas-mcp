import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import type { WriteLevel } from "../write-levels.js";
import { canvasId, idString } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

const discussionInclude = z.array(z.enum(["all_dates", "sections", "sections_user_count", "overrides"]));

const ownTopic = z.looseObject({
    author: z.looseObject({ id: idString }),
    is_announcement: z.literal(false).optional(),
    assignment_id: z.null().optional(),
});

// only an ordinary topic the user started is theirs to delete. A graded one takes its assignment with it
async function deleteTopicLevel(
    { course_id, topic_id }: { course_id: string; topic_id: string },
    canvas: CanvasClient,
): Promise<WriteLevel> {
    const [topic, me] = await Promise.all([
        canvas.get(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}`),
        canvas.get("/api/v1/users/self"),
    ]);
    const own = ownTopic.safeParse(topic);
    const user = z.looseObject({ id: idString }).safeParse(me);
    return own.success && user.success && own.data.author.id === user.data.id ? "coursework" : "teaching";
}

export const discussionTools = defineTools(
    {
        name: "canvas_list_discussion_topics",
        description:
            "List discussion topics for a course. Leaves out announcements, or returns only them with only_announcements=true. Optionally filter by search_term or include extra fields.",
        inputSchema: z.object({
            course_id: canvasId,
            only_announcements: z.boolean().optional(),
            search_term: z.string().optional(),
            include: discussionInclude.optional(),
        }),
        handler: async (args, { canvas }) => {
            const topics = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/discussion_topics`,
                {
                    per_page: 100,
                    only_announcements: args.only_announcements,
                    search_term: args.search_term || undefined,
                    include: args.include,
                },
            );
            return jsonResult(topics);
        },
    },
    {
        name: "canvas_get_discussion_topic",
        description: "Get one discussion topic by ID within a course: its prompt, dates and settings. Also opens an announcement, which Canvas stores as a topic. Use canvas_get_discussion_view for the replies.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
            include: discussionInclude.optional(),
        }),
        handler: async (args, { canvas }) => {
            const topic = await canvas.get(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}`,
                { include: args.include },
            );
            return jsonResult(topic);
        },
    },
    {
        name: "canvas_get_discussion_view",
        description:
            "Get the full threaded view of a discussion topic including all replies and participants.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const view = await canvas.get(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}/view`,
                {},
            );
            return jsonResult(view);
        },
    },
    {
        name: "canvas_list_discussion_entries",
        description: "List top-level entries (posts) for a discussion topic. Paginated.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const entries = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}/entries`,
                { per_page: 100 },
            );
            return jsonResult(entries);
        },
    },
    {
        name: "canvas_get_discussion_entry",
        description: "Get a single discussion entry by ID within a topic.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
            entry_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            // Canvas has no GET for entries/:id, single entries are read through entry_list
            const entries = await canvas.get<unknown>(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}/entry_list`,
                { ids: [args.entry_id] },
            );
            const entry: unknown = Array.isArray(entries) ? entries[0] : undefined;
            if (entry === undefined) {
                throw new Error(`Discussion entry ${args.entry_id} was not found in topic ${args.topic_id}.`);
            }
            return jsonResult(entry);
        },
    },

    {
        name: "canvas_create_discussion_topic",
        writes: "coursework",
        checkWith: "canvas_list_discussion_topics",
        description: "Create a new discussion topic in a course. Students can where the course allows it.",
        inputSchema: z.object({
            course_id: canvasId,
            title: z.string(),
            message: z.string(),
            discussion_type: z.enum(["side_comment", "threaded"]).optional(),
        }),
        handler: async (args, { canvas }) => {
            const topic = await canvas.post(
                `/api/v1/courses/${args.course_id}/discussion_topics`,
                {
                    title: args.title,
                    message: args.message,
                    discussion_type: args.discussion_type,
                },
            );
            return jsonResult(topic);
        },
    },
    {
        name: "canvas_post_discussion_entry",
        writes: "coursework",
        checkWith: "canvas_list_discussion_entries",
        description: "Post a top-level reply to a discussion topic.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
            message: z.string(),
        }),
        handler: async (args, { canvas }) => {
            const entry = await canvas.post(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}/entries`,
                { message: args.message },
            );
            return jsonResult(entry);
        },
    },
    {
        name: "canvas_reply_to_discussion_entry",
        writes: "coursework",
        checkWith: "canvas_list_discussion_entries",
        description: "Reply to an existing discussion entry.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
            entry_id: canvasId,
            message: z.string(),
        }),
        handler: async (args, { canvas }) => {
            const reply = await canvas.post(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}/entries/${args.entry_id}/replies`,
                { message: args.message },
            );
            return jsonResult(reply);
        },
    },
    {
        name: "canvas_delete_discussion_topic",
        writes: { from: "coursework", level: deleteTopicLevel },
        checkWith: "canvas_list_discussion_topics",
        description: "Delete a discussion topic you started, or any topic or announcement if you teach the course.",
        inputSchema: z.object({
            course_id: canvasId,
            topic_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.topic_id}`,
            );
            return jsonResult(result);
        },
    },
);
