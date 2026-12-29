import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { strictest, type WriteLevel } from "../write-levels.js";
import { canvasDate, canvasDateTime, canvasInstant, DAY_MS } from "./canvas-date.js";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

const eventDetails = {
    start_at: canvasDateTime.optional(),
    end_at: canvasDateTime.optional(),
    description: z.string().optional(),
    location_name: z.string().optional(),
    location_address: z.string().optional(),
    time_zone_edited: z.string().optional(),
    all_day: z.boolean().optional(),
    rrule: z.string().optional(),
    blackout_date: z.boolean().optional(),
};

const recurringEventScope = z.enum(["one", "all", "following"]);

const dateRange = {
    start_date: canvasDateTime.optional(),
    end_date: canvasDateTime.optional(),
};

function calendarLevel(contextCode: string): WriteLevel {
    if (/^user_\d+$/.test(contextCode)) return "personal";
    return /^group_\d+$/.test(contextCode) ? "coursework" : "teaching";
}

const eventCalendars = z.looseObject({
    context_code: z.string(),
    // a section's event names its course here
    effective_context_code: z.string().nullish(),
    all_context_codes: z.string().nullish(),
});

// an event ID says nothing about whose calendar it is on, so look, and count the one it would move to
async function eventLevel(
    { event_id, context_code }: { event_id: string; context_code?: string | undefined },
    canvas: CanvasClient,
): Promise<WriteLevel> {
    const event = eventCalendars.safeParse(await canvas.get(`/api/v1/calendar_events/${event_id}`));
    if (!event.success) return "teaching";
    const { context_code: current, effective_context_code: effective, all_context_codes: all } = event.data;
    const codes = [current, effective, context_code, ...(all ?? "").split(",")].filter((code): code is string => Boolean(code));
    return strictest(codes.map(calendarLevel));
}

export const calendarTools = defineTools(
    {
        name: "canvas_list_calendar_events",
        description:
            "List the authenticated user's calendar events (the default type) or assignments. Set type=assignment or type=sub_assignment to retrieve assignment-backed entries; all_events ignores date and undated filters. With no dates Canvas returns only today, and with no context_codes only the personal calendar, so pass course_<id> codes and a date range for course events.",
        inputSchema: z.object({
            context_codes: z.array(z.string()).max(10).optional(),
            ...dateRange,
            type: z.enum(["event", "assignment", "sub_assignment"]).optional(),
            undated: z.boolean().optional(),
            all_events: z.boolean().optional(),
            excludes: z.array(z.enum(["description", "child_events", "assignment"])).optional(),
            includes: z.array(z.enum(["web_conference", "series_natural_language"])).optional(),
            important_dates: z.boolean().optional(),
            blackout_date: z.boolean().optional(),
        }),
        handler: async (args, { canvas }) => {
            const events = await canvas.collectPaginated("/api/v1/calendar_events", {
                per_page: 100,
                context_codes: args.context_codes,
                start_date: args.start_date || undefined,
                end_date: args.end_date || undefined,
                type: args.type,
                undated: args.undated,
                all_events: args.all_events,
                excludes: args.excludes,
                includes: args.includes,
                important_dates: args.important_dates,
                blackout_date: args.blackout_date,
            });
            return jsonResult(events);
        },
    },
    {
        name: "canvas_list_upcoming_events",
        description:
            "List Canvas-selected upcoming assignments and calendar events for the authenticated user. Optional type, days, and limit filters are applied locally after Canvas returns its upcoming list.",
        inputSchema: z.object({
            type: z.enum(["assignment", "event"]).optional(),
            days: z.number().int().positive().optional(),
            limit: z.number().int().positive().optional(),
        }),
        handler: async (args, { canvas }) => {
            const events = await canvas.collectPaginated<Record<string, unknown>>(
                "/api/v1/users/self/upcoming_events",
                { per_page: 100 },
            );
            let filtered = events;
            if (args.type) {
                filtered = filtered.filter((event) => event["type"] === args.type);
            }
            if (args.days !== undefined) {
                const now = Date.now();
                const cutoff = now + args.days * DAY_MS;
                filtered = filtered.filter((event) => {
                    const start = canvasInstant(event["start_at"] ?? event["due_at"] ?? event["end_at"]);
                    const lastInstant = canvasInstant(event["end_at"] ?? event["due_at"] ?? event["start_at"]);
                    const end = lastInstant !== undefined && event["all_day"] === true ? lastInstant + DAY_MS : lastInstant;
                    if (start === undefined && end === undefined) return true;
                    if (end !== undefined && end < now) return false;
                    if (start !== undefined && start > cutoff) return false;
                    return true;
                });
            }
            if (args.limit !== undefined) {
                filtered = filtered.slice(0, args.limit);
            }
            return jsonResult(filtered);
        },
    },
    {
        name: "canvas_list_planner_items",
        description:
            "List planner items for the authenticated student. Optionally filter by date range or context_codes (for example course_123).",
        inputSchema: z.object({
            ...dateRange,
            context_codes: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const items = await canvas.collectPaginated("/api/v1/planner/items", {
                per_page: 100,
                start_date: args.start_date || undefined,
                end_date: args.end_date || undefined,
                context_codes: args.context_codes,
            });
            return jsonResult(items);
        },
    },
    {
        name: "canvas_list_todo_items",
        description:
            "Canvas's own to-do list: submissions waiting for your grade in courses you teach, and work you still have to hand in as a student. canvas_list_my_coursework covers a student's own work more fully.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            const todos = await canvas.collectPaginated("/api/v1/users/self/todo", { per_page: 100 });
            return jsonResult(todos);
        },
    },

    {
        name: "canvas_create_calendar_event",
        writes: { from: "personal", level: ({ context_code }) => calendarLevel(context_code) },
        checkWith: "canvas_list_calendar_events",
        description: "Create a calendar event. context_code user_<id> is your own calendar. A course_<id> calendar requires educator permissions.",
        inputSchema: z.object({
            context_code: z.string(),
            title: z.string(),
            ...eventDetails,
        }),
        handler: async (args, { canvas }) => {
            const event = await canvas.post("/api/v1/calendar_events", {
                calendar_event: {
                    context_code: args.context_code,
                    title: args.title,
                    start_at: args.start_at,
                    end_at: args.end_at,
                    description: args.description || undefined,
                    location_name: args.location_name || undefined,
                    location_address: args.location_address || undefined,
                    time_zone_edited: args.time_zone_edited || undefined,
                    all_day: args.all_day,
                    rrule: args.rrule || undefined,
                    blackout_date: args.blackout_date,
                },
            });
            return jsonResult(event);
        },
    },
    {
        name: "canvas_update_calendar_event",
        writes: { from: "personal", level: eventLevel },
        checkWith: "canvas_list_calendar_events",
        description:
            "Update a calendar event. For a recurring event, which controls whether one occurrence, all occurrences, or this and following occurrences are changed. Course calendars require educator permissions.",
        inputSchema: z.object({
            event_id: canvasId,
            context_code: z.string().optional(),
            title: z.string().optional(),
            ...eventDetails,
            which: recurringEventScope.optional(),
        }),
        handler: async (args, { canvas }) => {
            const { event_id, which, ...calendar_event } = args;
            const event = await canvas.put(`/api/v1/calendar_events/${event_id}`, { calendar_event, which });
            return jsonResult(event);
        },
    },
    {
        name: "canvas_delete_calendar_event",
        writes: { from: "personal", level: eventLevel },
        checkWith: "canvas_list_calendar_events",
        description:
            "Delete a calendar event. For a recurring event, which controls whether one occurrence, all occurrences, or this and following occurrences are deleted. Course calendars require educator permissions.",
        inputSchema: z.object({
            event_id: canvasId,
            cancel_reason: z.string().optional(),
            which: recurringEventScope.optional(),
        }),
        handler: async (args, { canvas }) => {
            const options = {
                ...(args.cancel_reason !== undefined ? { cancel_reason: args.cancel_reason } : {}),
                ...(args.which !== undefined ? { which: args.which } : {}),
            };
            const result = Object.keys(options).length > 0
                ? await canvas.delete(`/api/v1/calendar_events/${args.event_id}`, options)
                : await canvas.delete(`/api/v1/calendar_events/${args.event_id}`);
            return jsonResult(result);
        },
    },
    {
        name: "canvas_create_planner_note",
        writes: "personal",
        checkWith: "canvas_list_planner_items",
        description: "Create a planner note on the authenticated user's own planner.",
        inputSchema: z.object({
            title: z.string(),
            details: z.string().optional(),
            todo_date: canvasDate,
            course_id: canvasId.optional(),
        }),
        handler: async (args, { canvas }) => {
            const note = await canvas.post("/api/v1/planner_notes", {
                title: args.title,
                details: args.details || undefined,
                todo_date: args.todo_date,
                course_id: args.course_id,
            });
            return jsonResult(note);
        },
    },
    {
        name: "canvas_update_planner_note",
        writes: "personal",
        checkWith: "canvas_list_planner_items",
        description: "Update one of the authenticated user's planner notes.",
        inputSchema: z.object({
            note_id: canvasId,
            title: z.string().optional(),
            details: z.string().optional(),
            todo_date: canvasDate.optional(),
        }),
        handler: async (args, { canvas }) => {
            const { note_id, ...note } = args;
            const updated = await canvas.put(`/api/v1/planner_notes/${note_id}`, note);
            return jsonResult(updated);
        },
    },
    {
        name: "canvas_delete_planner_note",
        writes: "personal",
        checkWith: "canvas_list_planner_items",
        description: "Delete one of the authenticated user's planner notes.",
        inputSchema: z.object({
            note_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(`/api/v1/planner_notes/${args.note_id}`);
            return jsonResult(result);
        },
    },
    {
        name: "canvas_mark_planner_item_complete",
        writes: "personal",
        checkWith: "canvas_list_planner_items",
        description:
            "Mark or unmark an item complete on the authenticated user's planner. override_id is planner_override.id from canvas_list_planner_items. Items with no override yet cannot be marked with this tool.",
        inputSchema: z.object({
            override_id: canvasId,
            marked_complete: z.boolean(),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.put(`/api/v1/planner/overrides/${args.override_id}`, {
                marked_complete: args.marked_complete,
            });
            return jsonResult(result);
        },
    },
);
