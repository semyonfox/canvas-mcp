import { describe, expect, it, vi } from "vitest";
import type { WriteLevel } from "../src/write-levels.js";
import { createModernClient } from "./fixtures/mcp-client.js";

describe("write levels", () => {
    const LEVELS: WriteLevel[] = ["personal", "coursework", "teaching"];
    const canvasData: Record<string, unknown> = {
        "users/self": { id: "1" },
        "calendar_events/1": { id: "1", context_code: "user_1", all_context_codes: "user_1" },
        "calendar_events/2": { id: "2", context_code: "group_4", all_context_codes: "group_4" },
        "calendar_events/3": { id: "3", context_code: "course_section_9", effective_context_code: "course_5" },
        "files/1": { id: "1", folder_id: 10 },
        "files/2": { id: "2", folder_id: 20 },
        "files/3": { id: "3", folder_id: 30 },
        "folders/10": { context_type: "User", for_submissions: false },
        "folders/20": { context_type: "User", for_submissions: true },
        "folders/30": { context_type: "Course" },
        "courses/5/discussion_topics/1": { author: { id: "1" }, assignment_id: null },
        "courses/5/discussion_topics/2": { author: { id: "2" }, assignment_id: null },
        "courses/5/discussion_topics/3": { author: { id: "1" }, is_announcement: true },
    };
    const event = { title: "Study" };
    const message = { body: "Hi" };

    it.each<[string, Record<string, unknown>, WriteLevel]>([
        ["canvas_create_calendar_event", { ...event, context_code: "user_1" }, "personal"],
        ["canvas_create_calendar_event", { ...event, context_code: "group_4" }, "coursework"],
        ["canvas_create_calendar_event", { ...event, context_code: "course_5" }, "teaching"],
        ["canvas_update_calendar_event", { ...event, event_id: "1" }, "personal"],
        ["canvas_update_calendar_event", { ...event, event_id: "1", context_code: "course_5" }, "teaching"],
        ["canvas_update_calendar_event", { ...event, event_id: "3", context_code: "user_1" }, "teaching"],
        ["canvas_delete_calendar_event", { event_id: "2" }, "coursework"],
        ["canvas_delete_calendar_event", { event_id: "3" }, "teaching"],
        ["canvas_upload_file", { target: "user", filename: "a.txt", size: 1 }, "personal"],
        ["canvas_upload_file", { target: "submission", course_id: "5", assignment_id: "6", filename: "a.txt", size: 1 }, "coursework"],
        ["canvas_upload_file", { target: "course", course_id: "5", filename: "a.txt", size: 1 }, "teaching"],
        ["canvas_delete_file", { file_id: "1" }, "personal"],
        ["canvas_delete_file", { file_id: "2" }, "coursework"],
        ["canvas_delete_file", { file_id: "3" }, "teaching"],
        ["canvas_update_user_profile", { user_id: "1", bio: "x" }, "personal"],
        ["canvas_update_user_profile", { user_id: "2", bio: "x" }, "teaching"],
        ["canvas_delete_discussion_topic", { course_id: "5", topic_id: "1" }, "coursework"],
        ["canvas_delete_discussion_topic", { course_id: "5", topic_id: "2" }, "teaching"],
        ["canvas_delete_discussion_topic", { course_id: "5", topic_id: "3" }, "teaching"],
        ["canvas_send_conversation", { ...message, recipients: ["7", "group_4", "course_5_teachers"] }, "coursework"],
        ["canvas_send_conversation", { ...message, recipients: ["7", "course_5"] }, "teaching"],
        ["canvas_reply_to_conversation", { ...message, conversation_id: "8" }, "coursework"],
        ["canvas_send_bulk_messages", { ...message, recipients: ["section_9_students"] }, "teaching"],
    ])("%s with %j changes Canvas only from the %s level", async (name, args, needed) => {
        for (const writes of LEVELS) {
            const sent: string[] = [];
            const canvasFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
                const method = init?.method ?? "GET";
                sent.push(method);
                const body = method === "GET" ? canvasData[new URL(String(input)).pathname.replace("/api/v1/", "")] : { id: "1" };
                return Response.json(body ?? {}, { status: body ? 200 : 404 });
            });
            const { client, handler } = await createModernClient(canvasFetch, { writes });
            const result = await client.callTool({ name, arguments: args }).catch((error: unknown) => String(error));
            await client.close();
            await handler.close();

            const allowed = LEVELS.indexOf(writes) >= LEVELS.indexOf(needed);
            expect(sent.some((method) => method !== "GET"), writes).toBe(allowed);
            if (!allowed) expect(JSON.stringify(result)).toMatch(new RegExp(`CANVAS_ENABLE_WRITES to ${needed}|not found`));
            // every argument is fine at the top level, so it asks Canvas nothing first
            if (writes === "teaching") expect(sent).toHaveLength(1);
        }
    });
});
