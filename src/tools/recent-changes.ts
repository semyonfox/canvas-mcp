import { z } from "zod";
import { htmlText } from "../file-text/markup.js";
import { canvasDateTime, DAY_MS } from "./canvas-date.js";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

const changeKind = z.enum(["deadline", "assignment", "grade", "announcement", "discussion", "message", "submission", "other"]);
type ChangeKind = z.infer<typeof changeKind>;

const streamItem = z.object({
    type: z.string(),
    notification_category: z.string().nullish(),
    title: z.string().nullish(),
    course_id: canvasId.nullish(),
    created_at: z.iso.datetime({ offset: true }).nullish(),
    updated_at: z.iso.datetime({ offset: true }).nullish(),
    message: z.string().nullish(),
    html_url: z.string().nullish(),
});

const categories = new Map<string, ChangeKind>([
    ["Due Date", "deadline"],
    ["Course Content", "assignment"],
    ["Grading", "grade"],
    ["Announcement", "announcement"],
    ["Discussion", "discussion"],
    ["DiscussionEntry", "discussion"],
    ["DiscussionMention", "discussion"],
    ["Conversation Message", "message"],
    ["Submission Comment", "submission"],
]);

const types = new Map<string, ChangeKind>([
    ["Announcement", "announcement"],
    ["DiscussionTopic", "discussion"],
    ["DiscussionEntry", "discussion"],
    ["Conversation", "message"],
    ["Message", "message"],
    ["Submission", "submission"],
    ["Assignment", "assignment"],
]);

export const recentChangeTools = defineTools(
    {
        name: "canvas_list_recent_changes",
        description:
            "What's new for the student since a date, one short row each: moved deadlines, new assignments, announcements, " +
            "grades and messages. Use canvas_list_my_coursework for what is due and canvas_list_my_feedback for marks. Canvas decides what enters the stream, so an empty list does not prove nothing changed.",
        inputSchema: z.object({
            since: canvasDateTime.optional().describe("Inclusive start, default seven days ago. A date alone starts at midnight UTC."),
            course_ids: z.array(canvasId).optional(),
            kinds: z.array(changeKind).optional().describe("Canvas also puts new assignments in the deadline category."),
        }),
        handler: async (args, { canvas }) => {
            const since = args.since ?? new Date(Date.now() - 7 * DAY_MS).toISOString();
            const start = Date.parse(since);
            const courses = args.course_ids && new Set(args.course_ids);
            const counts: Partial<Record<ChangeKind, number>> = {};
            const items = [];

            // Canvas pages by stream item instance ID, so a later page can still contain a recent update
            const stream = await canvas.collectPaginated("/api/v1/users/self/activity_stream", { per_page: 100 });
            for (const raw of stream) {
                const item = streamItem.parse(raw);
                const at = item.updated_at ?? item.created_at;
                if (!at || Date.parse(at) < start) continue;
                if (courses && (!item.course_id || !courses.has(item.course_id))) continue;

                const kind = item.type === "Message" && item.notification_category
                    ? categories.get(item.notification_category) ?? "other"
                    : types.get(item.type) ?? "other";
                if (args.kinds && !args.kinds.includes(kind)) continue;

                const text = htmlText(item.message ?? "").replace(/\s+/g, " ").trim();
                items.push({
                    kind,
                    title: item.title ?? null,
                    course_id: item.course_id ?? null,
                    at,
                    summary: Array.from(text).slice(0, 300).join(""),
                    url: item.html_url ?? null,
                });
                counts[kind] = (counts[kind] ?? 0) + 1;
            }
            items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
            return jsonResult({ since, counts, items });
        },
    },
);
