import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CanvasClient } from "../src/canvas/client.js";
import type { CanvasMode } from "../src/config.js";
import {
    createCanvasMcpServer,
    isAvailableTool,
    isListedTool,
    isReadOnlyTool,
    SERVER_NAME,
    SERVER_VERSION,
    type CanvasMcpServerOptions,
} from "../src/server.js";
import { allTools } from "../src/tools/index.js";
import type { ToolDef } from "../src/tools/types.js";
import type { WriteLevel } from "../src/write-levels.js";

interface CapturedRequest {
    headers: Headers;
    body: string;
}

async function createModernClient(canvasFetch = vi.fn(), options: CanvasMcpServerOptions = {}) {
    const canvas = new CanvasClient({
        domain: "canvas.example.test",
        token: "test-token",
        fetch: canvasFetch,
    });
    const handler = createMcpHandler(() => createCanvasMcpServer(() => canvas, options), {
        legacy: "stateless",
        responseMode: "auto",
    });
    const requests: CapturedRequest[] = [];
    const transport = new StreamableHTTPClientTransport(new URL("http://mcp.example.test/mcp"), {
        fetch: async (input, init) => {
            const request = new Request(input, init);
            requests.push({ headers: new Headers(request.headers), body: await request.clone().text() });
            return handler.fetch(request);
        },
    });
    const client = new Client(
        { name: "canvas-mcp-integration-test", version: "1.0.0" },
        { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );

    await client.connect(transport);
    return { canvasFetch, client, handler, requests };
}

describe("Canvas MCP v2 server", () => {
    const closeables: Array<{ client: Client; handler: { close(): Promise<void> } }> = [];

    afterEach(async () => {
        await Promise.all(
            closeables.splice(0).map(async ({ client, handler }) => {
                await client.close();
                await handler.close();
            }),
        );
    });

    it("serves the 2026-07-28 discovery, cache, metadata, and structured-tool contracts", async () => {
        const canvasFetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ id: "9007199254740993", name: "Ada Lovelace" }), {
                headers: { "content-type": "application/json" },
            }),
        );
        const connection = await createModernClient(canvasFetch, { writes: "teaching", mode: "teacher" });
        closeables.push(connection);

        expect(connection.client.getProtocolEra()).toBe("modern");
        expect(connection.client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
        expect(connection.client.getServerVersion()).toEqual({ name: SERVER_NAME, version: SERVER_VERSION });
        expect(connection.client.getDiscoverResult()).toMatchObject({
            ttlMs: 300_000,
            cacheScope: "private",
            supportedVersions: expect.arrayContaining(["2026-07-28"]),
        });

        const toolList = await connection.client.listTools();
        expect(toolList).toMatchObject({ ttlMs: 300_000, cacheScope: "private" });

        const profile = toolList.tools.find((tool) => tool.name === "canvas_get_my_profile");
        expect(profile).toMatchObject({
            title: "Canvas: Get My Profile",
            annotations: {
                readOnlyHint: true,
                idempotentHint: true,
                destructiveHint: false,
                openWorldHint: true,
            },
        });
        expect(toolList.tools.find((tool) => tool.name === "canvas_update_rubric")).toMatchObject({
            annotations: { destructiveHint: true },
        });
        expect(toolList.tools.find((tool) => tool.name === "canvas_delete_page")).toMatchObject({
            annotations: { destructiveHint: true },
        });
        expect(
            toolList.tools.find((tool) => tool.name === "canvas_update_page")?.annotations?.destructiveHint,
        ).not.toBe(false);

        const result = await connection.client.callTool({ name: "canvas_get_my_profile", arguments: {} });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({ id: "9007199254740993", name: "Ada Lovelace" });
        expect(canvasFetch).toHaveBeenCalledWith(
            "https://canvas.example.test/api/v1/users/self/profile",
            expect.objectContaining({ method: "GET" }),
        );

        expect(connection.requests).not.toHaveLength(0);
        expect(connection.requests[0]?.headers.get("mcp-protocol-version")).toBe("2026-07-28");
        expect(connection.requests[0]?.headers.get("mcp-method")).toBe("server/discover");
        expect(connection.requests.every((request) => !request.headers.has("mcp-session-id"))).toBe(true);
        expect(connection.requests.map((request) => JSON.parse(request.body).method)).not.toContain("initialize");
    });

    it("registers only read tools unless writes are enabled", async () => {
        const readOnly = await createModernClient();
        closeables.push(readOnly);
        const names = (await readOnly.client.listTools()).tools.map((tool) => tool.name);

        expect(names).toEqual(allTools.filter((tool) => isReadOnlyTool(tool) && isListedTool(tool)).map((tool) => tool.name));
        expect(names).toContain("canvas_list_my_coursework");
        expect(names).not.toContain("canvas_submit_assignment");
        expect(names).not.toContain("canvas_send_conversation");
        expect(names).not.toContain("canvas_mark_module_item_read");
        expect(readOnly.client.getInstructions()).toContain("read-only");
        expect(readOnly.client.getInstructions()).toContain("CANVAS_MODE=teacher");

        const readWrite = await createModernClient(vi.fn(), { writes: "teaching" });
        closeables.push(readWrite);
        const writeNames = (await readWrite.client.listTools()).tools.map((tool) => tool.name);
        expect(writeNames).toContain("canvas_submit_assignment");
        expect(writeNames).not.toContain("canvas_grade_submission");
    });

    it("preserves large module IDs over MCP and gives unsafe numbers a retry instruction", async () => {
        const canvasFetch = vi.fn().mockImplementation(async () => new Response(
            '[{"id":9223372036854775807,"prerequisite_module_ids":[9007199254740993],"position":1}]',
        ));
        const connection = await createModernClient(canvasFetch);
        closeables.push(connection);

        const modules = (await connection.client.listTools()).tools.find((tool) => tool.name === "canvas_list_modules");
        expect(modules?.inputSchema.properties?.course_id).toMatchObject({ type: "string" });
        expect(modules?.inputSchema.required).toContain("course_id");

        const result = await connection.client.callTool({
            name: "canvas_list_modules", arguments: { course_id: "9223372036854775807" },
        });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual([
            { id: "9223372036854775807", prerequisite_module_ids: ["9007199254740993"], position: 1 },
        ]);
        expect(result.content).toContainEqual({ type: "text", text: JSON.stringify(result.structuredContent) });
        expect(canvasFetch.mock.calls[0]?.[0]).toBe(
            "https://canvas.example.test/api/v1/courses/9223372036854775807/modules?per_page=100",
        );

        const unsafe = await connection.client.callTool({
            name: "canvas_list_modules", arguments: { course_id: JSON.parse("9223372036854775807") },
        });
        expect(unsafe.isError).toBe(true);
        expect(JSON.stringify(unsafe.content)).toContain("Resend the original ID as a quoted decimal string");
        expect(canvasFetch).toHaveBeenCalledTimes(1);

        const legacy = await connection.client.callTool({ name: "canvas_list_modules", arguments: { course_id: 42 } });
        expect(legacy.isError).not.toBe(true);
        expect(canvasFetch.mock.calls[1]?.[0]).toContain("/courses/42/modules?");
    });

    it("lists teaching tools only in teacher mode and never lists a replaced name", async () => {
        const teacher = await createModernClient(vi.fn(), { writes: "teaching", mode: "teacher" });
        closeables.push(teacher);
        const names = (await teacher.client.listTools()).tools.map((tool) => tool.name);

        expect(teacher.client.getInstructions()).toContain("CANVAS_MODE=student");
        expect(names).toContain("canvas_grade_submission");
        expect(names).not.toContain("canvas_submit_grade");
        expect(names).not.toContain("canvas_get_file_download_url");
    });

    it("still answers calls to unlisted tools, but not to writes on a read-only server", async () => {
        const canvasFetch = vi.fn().mockImplementation(async () => Response.json({ id: "5", url: "https://files.example.test/5" }));
        const connection = await createModernClient(canvasFetch);
        closeables.push(connection);

        const link = await connection.client.callTool({ name: "canvas_get_file_download_url", arguments: { file_id: "5" } });
        expect(link.structuredContent).toEqual({ url: "https://files.example.test/5" });
        const rubric = await connection.client.callTool({ name: "canvas_get_rubric", arguments: { course_id: "1", rubric_id: "5" } });
        expect(rubric.isError).not.toBe(true);

        await expect(connection.client.callTool({
            name: "canvas_submit_grade",
            arguments: { course_id: "1", assignment_id: "2", user_id: "3", posted_grade: "90" },
        })).rejects.toThrow("not found");
        expect(canvasFetch).toHaveBeenCalledTimes(2);
    });
});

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

describe("read-only tool classification", () => {
    const READ_METHODS = new Set(["get", "getRaw", "downloadFile", "getPaginated", "collectPaginated", "graphql"]);

    it("never lets a get or list tool call a mutating Canvas method", async () => {
        const offenders: string[] = [];
        for (const tool of allTools.filter(isReadOnlyTool)) {
            const called = new Set<string>();
            const canvas = new Proxy({}, {
                get: (_target, prop) => {
                    const method = String(prop);
                    if (method === "then") return undefined;
                    called.add(method);
                    if (method === "getPaginated") return async function* () {};
                    return async () => (method === "collectPaginated" ? [] : null);
                },
            }) as CanvasClient;
            // required arguments stay empty, so a handler may throw once it reaches one
            const parsed = tool.inputSchema.safeParse({});
            const args: unknown = parsed.success ? parsed.data : {};
            await tool.handler(args, { canvas }).catch(() => undefined);
            expect(called.size, `${tool.name} never reached Canvas`).toBeGreaterThan(0);
            const writes = [...called].filter((method) => !READ_METHODS.has(method));
            if (writes.length > 0) offenders.push(`${tool.name}: ${writes.join(", ")}`);
        }
        expect(offenders).toEqual([]);
    });
});

describe("tool registry contract", () => {
    const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const names = allTools.map((tool) => tool.name);

    it("names every tool canvas_<verb>_<noun> in snake case", () => {
        expect(names.filter((name) => !/^canvas_[a-z]+(_[a-z0-9]+)+$/.test(name))).toEqual([]);
        expect(new Set(names).size).toBe(names.length);
    });

    it("keeps TOOL_MANIFEST.md and the README counts in step with the registry", () => {
        const manifest = read("TOOL_MANIFEST.md");
        const [, registered = ""] = manifest.split("## Registered tools");
        const listed = [...registered.matchAll(/`(canvas_[a-z0-9_]+)`/g)].map((match) => match[1]);
        expect([...listed].sort()).toEqual([...names].sort());

        const readCount = allTools.filter(isReadOnlyTool).length;
        const writeCount = allTools.length - readCount;
        const lists = (mode: CanvasMode) => allTools.filter((tool) => isListedTool(tool, mode));
        const modules = read("src/tools/index.ts").match(/^\s+\.\.\.\w+Tools,$/gm)?.length;
        expect(manifest).toContain(`**${allTools.length} tools across ${modules} source modules**`);
        expect(manifest).toContain(`only the ${readCount} \`canvas_get_*\``);
        expect(manifest).toContain(`The other ${writeCount} change Canvas state`);
        const studentReads = lists("student").filter(isReadOnlyTool).length;
        expect(manifest).toContain(`lists ${studentReads} tools, or ${lists("student").length} with writes on`);
        for (const [heading, matches] of [
            ["Personal", (tool: ToolDef) => tool.writes === "personal"],
            ["Coursework", (tool: ToolDef) => tool.writes === "coursework"],
            ["Depends on the request", (tool: ToolDef) => typeof tool.writes === "object"],
            ["Teaching", (tool: ToolDef) => tool.writes === "teaching"],
        ] as const) {
            const section = manifest.split(`### ${heading}\n`)[1]?.split("\n#")[0] ?? "";
            expect([...section.matchAll(/`(canvas_\w+)`/g)].map((match) => match[1]).sort(), heading)
                .toEqual(allTools.filter(matches).map((tool) => tool.name).sort());
        }
        const levels = ["personal", "coursework", "teaching"] as const;
        const [student, teacher] = (["student", "teacher"] as const).map((mode) =>
            levels.map((level) => lists(mode).filter((tool) => isAvailableTool(tool, level)).length));
        expect(manifest).toContain(`lists ${student?.[0]} tools at \`personal\`, ${student?.[1]} at \`coursework\` and ${student?.[2]} at \`teaching\``);
        expect(manifest).toContain(`In teacher mode it lists ${teacher?.[0]}, ${teacher?.[1]} and ${teacher?.[2]}.`);
        const olderNames = [...manifest.matchAll(/^\| `(canvas_\w+)` \| `(canvas_\w+)` \|$/gm)].map((row) => [row[1], row[2]]);
        expect(olderNames).toEqual(allTools.flatMap((tool) => (tool.replacedBy ? [[tool.name, tool.replacedBy]] : [])));
        const staffSection = manifest.split("### Teacher tools")[1]?.split("### ")[0] ?? "";
        expect([...staffSection.matchAll(/`(canvas_\w+)`/g)].map((match) => match[1])).toEqual(
            lists("teacher").filter((tool) => tool.staff).map((tool) => tool.name),
        );

        const readme = read("README.md");
        expect(readme).toContain(`lists all ${allTools.length} tools`);
        expect(readme).toContain(`its ${readCount} read tools`);
        expect(readme).toContain(`register the ${writeCount} tools`);
        for (const level of levels) {
            const count = allTools.filter((tool) => tool.writes !== undefined && isAvailableTool(tool, level)).length;
            expect(readme).toMatch(new RegExp(`^\\| \`${level}\` \\|.*\\| ${count} \\|$`, "m"));
        }
        expect(readme).toContain(`lists the ${studentReads} a student can use`);
    });

    it("gives every tool a mocked-client test in tests/tools", () => {
        const dir = new URL("./tools/", import.meta.url);
        const tests = readdirSync(dir).map((file) => readFileSync(new URL(file, dir), "utf8")).join("\n");
        expect(names.filter((name) => !tests.includes(`"${name}"`))).toEqual([]);
    });

    it("advertises text and validates every Canvas ID, including arrays and nested arguments", () => {
        const id = "9007199254740993";
        function check(schema: z.ZodType, path: string, isId = false): void {
            if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable || schema instanceof z.ZodDefault) {
                check(schema.unwrap(), path, isId);
            } else if (schema instanceof z.ZodArray) {
                check(schema.element, `${path}[]`, isId);
            } else if (schema instanceof z.ZodObject) {
                for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
                    // page selectors and login names are textual addresses, not decimal IDs
                    const decimalId = /(^|_)ids?$/.test(key) && !["page_url_or_id", "login_id"].includes(key);
                    check(field, `${path}.${key}`, decimalId || key === "recipients");
                }
            } else if (isId) {
                expect(schema.parse(id), path).toBe(id);
                expect(schema.parse(42), path).toBe("42");
                expect(schema.parse(Number.MAX_SAFE_INTEGER), path).toBe(String(Number.MAX_SAFE_INTEGER));
                const unsafe = schema.safeParse(JSON.parse("9007199254740993"));
                expect(unsafe.success, path).toBe(false);
                if (!unsafe.success) expect(unsafe.error.message, path).toContain("Resend the original ID");
                const advertised = JSON.stringify(z.toJSONSchema(schema, { io: "input" }));
                expect(advertised, path).not.toMatch(/"type":"(?:integer|number)"/);
                expect(advertised, path).toContain('"type":"string"');
            }
        }
        for (const tool of allTools) check(tool.inputSchema, tool.name);
    });

    it("matches SERVER_VERSION to package.json so a release tag can pass", () => {
        expect(SERVER_VERSION).toBe(JSON.parse(read("package.json")).version);
    });
});
