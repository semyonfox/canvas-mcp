import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { CanvasClient } from "../src/canvas/client.js";
import { isListedTool } from "../src/server.js";
import { allTools } from "../src/tools/index.js";
import type { ToolDef } from "../src/tools/types.js";

const listed = allTools.filter((tool) => isListedTool(tool, "teacher"));

type Schema = z.core.JSONSchema.JSONSchema;

function sampleValue(schema: Schema): unknown {
    const option = schema.anyOf?.[0];
    if (typeof option === "object") return sampleValue(option);
    if (schema.enum) return schema.enum[0];
    if (schema.const !== undefined) return schema.const;
    if (schema.type === "array") return typeof schema.items === "object" && !Array.isArray(schema.items) ? [sampleValue(schema.items)] : [];
    if (schema.type === "object") return sampleArgs(schema);
    if (schema.type === "boolean") return true;
    return schema.type === "string" ? "1" : 1;
}

function sampleArgs(schema: Schema, keys = schema.required ?? []): Record<string, unknown> {
    return Object.fromEntries(keys.map((key) => {
        const field = schema.properties?.[key];
        return [key, typeof field === "object" ? sampleValue(field) : "1"];
    }));
}

// the requests a tool makes when given as few arguments as it accepts
async function canvasRequests(tool: ToolDef): Promise<string> {
    const requests: string[] = [];
    const canvas = new Proxy({}, {
        get: (_target, method) => async (path: string) => {
            requests.push(`${method === "collectPaginated" ? "get" : String(method)} ${path}`);
            return method === "collectPaginated" ? [{ id: "1" }] : { id: "1" };
        },
    }) as CanvasClient;
    const schema = z.toJSONSchema(tool.inputSchema, { io: "input" });
    // some tools need one of several optional arguments, so try them all when the required ones send nothing
    for (const sample of [sampleArgs(schema), sampleArgs(schema, Object.keys(schema.properties ?? {}))]) {
        if (requests.length > 0) break;
        const parsed = tool.inputSchema.safeParse(sample);
        await tool.handler((parsed.success ? parsed.data : sample) as never, { canvas }).catch(() => undefined);
    }
    return requests.join(" + ");
}

// tools that start with the same request but do different jobs. Before adding a line, try extending the tool that
// exists, or give the older name replacedBy so it stays callable without being listed
const REVIEWED = [
    // each keeps a different kind of planner item
    "canvas_list_peer_reviews_todo = canvas_list_planner_items = canvas_list_my_quizzes",
    // submitting reads the assignment first to check it is still open
    "canvas_submit_assignment = canvas_get_assignment_feedback",
    // one describes the file, the other downloads and reads it
    "canvas_get_file = canvas_get_file_text",
    // the raw feed keeps read states and full bodies that the dated summary leaves out
    "canvas_list_activity_stream = canvas_list_recent_changes",
    // only the older one takes a user_id, which a peer reviewer or grader needs
    "canvas_get_my_submission = canvas_get_submission_comments",
    // same request for a whole class, but a teacher would not look for it under "my submissions"
    "canvas_list_my_submissions = canvas_get_all_students_status",
    "canvas_grade_submission = canvas_grade_with_rubric",
    "canvas_create_announcement = canvas_create_discussion_topic",
    "canvas_bulk_delete_announcements = canvas_delete_discussion_topic",
    "canvas_send_conversation = canvas_send_bulk_messages",
];

describe("tool overlap", () => {
    it("lists no two tools that send Canvas the same requests", async () => {
        const byRequests = new Map<string, string[]>();
        for (const tool of listed) {
            const requests = await canvasRequests(tool);
            expect(requests, tool.name).not.toBe("");
            byRequests.set(requests, [...(byRequests.get(requests) ?? []), tool.name]);
        }
        const shared = [...byRequests.values()].filter((names) => names.length > 1).map((names) => names.join(" = "));
        expect(shared.sort()).toEqual([...REVIEWED].sort());
    });

    it("points every older name at a listed tool", () => {
        const names = new Set(listed.map((tool) => tool.name));
        const lost = allTools.filter((tool) => tool.replacedBy !== undefined && !names.has(tool.replacedBy));
        expect(lost.map((tool) => tool.name)).toEqual([]);
    });
});
