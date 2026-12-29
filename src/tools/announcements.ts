import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { failureText } from "../canvas/errors.js";
import { canvasDateTime } from "./canvas-date.js";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonErrorResult, jsonResult } from "./types.js";

const ANNOUNCEMENTS = "canvas_list_discussion_topics with only_announcements=true";

async function activeCourseCodes(canvas: CanvasClient): Promise<string[]> {
    const courses = await canvas.collectPaginated<{ id: string | number }>("/api/v1/courses", {
        per_page: 100,
        enrollment_state: "active",
    });
    return courses.map((course) => `course_${course.id}`);
}

// given only a start_date, Canvas stops 28 days after it. Run an older one up to today, and leave a recent one
// alone so a teacher still sees announcements scheduled for the coming days
function endDateFor(startDate: string | undefined): string | undefined {
    const now = new Date();
    if (startDate === undefined || Date.parse(startDate) + 28 * 86_400_000 >= now.getTime()) return undefined;
    return now.toISOString();
}

export const announcementTools = defineTools(
    {
        name: "canvas_list_announcements",
        description:
            "Announcements with their full text, from the courses in context_codes (e.g. ['course_123']) or from every active course when it is omitted. Covers the last 14 days unless you pass start_date, so pass an early one for a whole semester.",
        inputSchema: z.object({
            context_codes: z.array(z.string()).min(1).optional(),
            start_date: canvasDateTime.optional(),
            end_date: canvasDateTime.optional(),
            active_only: z.boolean().optional(),
        }),
        handler: async (args, { canvas }) => {
            const contextCodes = args.context_codes ?? await activeCourseCodes(canvas);
            if (contextCodes.length === 0) return jsonResult([]);
            const announcements = await canvas.collectPaginated("/api/v1/announcements", {
                per_page: 100,
                context_codes: contextCodes,
                start_date: args.start_date,
                end_date: args.end_date ?? endDateFor(args.start_date),
                active_only: args.active_only,
            });
            return jsonResult(announcements);
        },
    },
    {
        name: "canvas_list_course_announcements",
        replacedBy: "canvas_list_discussion_topics",
        description:
            "List announcements for a specific course (backed by discussion_topics?only_announcements=true). Paginated.",
        inputSchema: z.object({
            course_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const announcements = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/discussion_topics`,
                {
                    per_page: 100,
                    only_announcements: true,
                },
            );
            return jsonResult(announcements);
        },
    },
    {
        name: "canvas_get_announcement",
        replacedBy: "canvas_get_discussion_topic",
        description:
            "Get a single announcement by its discussion topic ID within a course. Announcements are discussion topics with is_announcement=true.",
        inputSchema: z.object({
            course_id: canvasId,
            announcement_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const announcement = await canvas.get(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.announcement_id}`,
                {},
            );
            return jsonResult(announcement);
        },
    },
    {
        name: "canvas_list_account_notifications",
        description:
            "List institution-wide account notifications (global banners) for the authenticated user.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const notifications = await canvas.collectPaginated("/api/v1/accounts/self/account_notifications", {
                per_page: 100,
            });
            return jsonResult(notifications);
        },
    },

    {
        name: "canvas_create_announcement",
        writes: "teaching",
        checkWith: ANNOUNCEMENTS,
        staff: true,
        description: "Create an announcement in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            title: z.string(),
            message: z.string(),
            delayed_post_at: canvasDateTime.optional(),
        }),
        handler: async (args, { canvas }) => {
            const announcement = await canvas.post(
                `/api/v1/courses/${args.course_id}/discussion_topics`,
                {
                    is_announcement: true,
                    title: args.title,
                    message: args.message,
                    delayed_post_at: args.delayed_post_at,
                },
            );
            return jsonResult(announcement);
        },
    },
    {
        name: "canvas_delete_announcement",
        writes: "teaching",
        checkWith: ANNOUNCEMENTS,
        replacedBy: "canvas_delete_discussion_topic",
        staff: true,
        description: "Delete an announcement from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            announcement_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/discussion_topics/${args.announcement_id}`,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_bulk_delete_announcements",
        writes: "teaching",
        checkWith: ANNOUNCEMENTS,
        staff: true,
        description:
            "Delete multiple announcements from a course serially to respect Canvas rate limits. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            announcement_ids: z.array(canvasId).min(1),
        }),
        handler: async (args, { canvas }) => {
            const deleted: string[] = [];
            const failed: Array<{ id: string; error: string }> = [];
            for (const id of new Set<string>(args.announcement_ids)) {
                try {
                    await canvas.delete(`/api/v1/courses/${args.course_id}/discussion_topics/${id}`);
                    deleted.push(id);
                } catch (error) {
                    failed.push({ id, error: failureText(error, ANNOUNCEMENTS) });
                }
            }
            return failed.length > 0 ? jsonErrorResult({ deleted, failed }) : jsonResult({ deleted, failed });
        },
    },
);
