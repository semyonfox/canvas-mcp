import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CanvasClient } from "../src/canvas/client.js";
import {
    createCanvasMcpServer,
    isReadOnlyTool,
    SERVER_NAME,
    SERVER_VERSION,
    type CanvasMcpServerOptions,
} from "../src/server.js";
import { allTools } from "../src/tools/index.js";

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
        const connection = await createModernClient(canvasFetch, { enableWrites: true });
        closeables.push(connection);

        expect(connection.client.getProtocolEra()).toBe("modern");
        expect(connection.client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
        expect(connection.client.getServerVersion()).toEqual({ name: SERVER_NAME, version: SERVER_VERSION });
        expect(connection.client.getDiscoverResult()).toMatchObject({
            ttlMs: 300_000,
            cacheScope: "public",
            supportedVersions: expect.arrayContaining(["2026-07-28"]),
        });

        const toolList = await connection.client.listTools();
        expect(toolList).toMatchObject({ ttlMs: 300_000, cacheScope: "public" });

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
        expect(toolList.tools.find((tool) => tool.name === "canvas_delete_page")).toMatchObject({
            annotations: { destructiveHint: true },
        });
        expect(
            toolList.tools.find((tool) => tool.name === "canvas_update_page")?.annotations?.destructiveHint,
        ).toBeUndefined();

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

        expect(names).toHaveLength(allTools.filter(isReadOnlyTool).length);
        expect(names).toContain("canvas_list_my_coursework");
        expect(names.filter((name) => !/^canvas_(get|list)_/.test(name))).toEqual([]);
        expect(readOnly.client.getInstructions()).toContain("read-only");

        const readWrite = await createModernClient(vi.fn(), { enableWrites: true });
        closeables.push(readWrite);
        expect((await readWrite.client.listTools()).tools).toHaveLength(allTools.length);
    });

    it("rejects write calls without contacting Canvas, and issues them only when writes are enabled", async () => {
        const canvasFetch = vi.fn(async () => new Response(JSON.stringify({
            id: "9",
            name: "Ada",
            deleted: true,
            upload_url: "https://canvas.example.test/files/slot",
            upload_params: {},
        }), { status: 200, headers: { "content-type": "application/json" } }));
        const blocked = await createModernClient(canvasFetch);
        closeables.push(blocked);

        const writes = [
            ["canvas_submit_assignment", { course_id: "1", assignment_id: "2", submission_type: "online_text_entry", body: "answer" }],
            ["canvas_delete_file", { file_id: "9" }],
            ["canvas_send_conversation", { recipients: ["7"], body: "hello" }],
            ["canvas_grade_submission", { course_id: "1", assignment_id: "2", user_id: "3", posted_grade: "A" }],
            ["canvas_mark_module_item_read", { course_id: "1", module_id: "2", item_id: "3" }],
            ["canvas_mark_submission_read", { course_id: "1", assignment_id: "2" }],
            ["canvas_upload_file", { target: "user", filename: "notes.txt", size: 4 }],
            ["canvas_create_announcement", { course_id: "1", title: "Hi", message: "There" }],
            ["canvas_start_quiz_attempt", { course_id: "1", quiz_id: "2" }],
            ["canvas_delete_page", { course_id: "1", page_url_or_id: "home" }],
            ["canvas_update_my_settings", { manual_mark_as_read: true }],
            ["canvas_post_submission_comment", { course_id: "1", assignment_id: "2", comment: "thanks" }],
        ] as const;

        for (const [name, args] of writes) {
            let message = "";
            try {
                const result = await blocked.client.callTool({ name, arguments: { ...args } });
                message = result.isError ? `error result ${JSON.stringify(result.content)}` : "call succeeded";
            } catch (error) {
                message = error instanceof Error ? error.message : String(error);
            }
            expect({ name, message, canvasCalls: canvasFetch.mock.calls.length }).toEqual({
                name,
                message: expect.stringMatching(/not found/i),
                canvasCalls: 0,
            });
        }

        const profile = await blocked.client.callTool({ name: "canvas_get_my_profile", arguments: {} });
        expect(profile.isError).not.toBe(true);
        expect(canvasFetch.mock.calls.map((call) => `${call[1]?.method} ${call[0]}`)).toEqual([
            "GET https://canvas.example.test/api/v1/users/self/profile",
        ]);

        const enabled = await createModernClient(canvasFetch, { enableWrites: true });
        closeables.push(enabled);
        const issued = [
            ["canvas_delete_file", { file_id: "9" }, "DELETE", "https://canvas.example.test/api/v1/files/9"],
            ["canvas_send_conversation", { recipients: ["7"], body: "hello" }, "POST", "https://canvas.example.test/api/v1/conversations"],
            ["canvas_grade_submission", { course_id: "1", assignment_id: "2", user_id: "3", posted_grade: "A" }, "PUT", "https://canvas.example.test/api/v1/courses/1/assignments/2/submissions/3"],
            ["canvas_mark_module_item_read", { course_id: "1", module_id: "2", item_id: "3" }, "POST", "https://canvas.example.test/api/v1/courses/1/modules/2/items/3/mark_read"],
            ["canvas_mark_submission_read", { course_id: "1", assignment_id: "2" }, "PUT", "https://canvas.example.test/api/v1/courses/1/assignments/2/submissions/self/read"],
            ["canvas_upload_file", { target: "user", filename: "notes.txt", size: 4 }, "POST", "https://canvas.example.test/api/v1/users/self/files"],
            ["canvas_create_announcement", { course_id: "1", title: "Hi", message: "There" }, "POST", "https://canvas.example.test/api/v1/courses/1/discussion_topics"],
            ["canvas_start_quiz_attempt", { course_id: "1", quiz_id: "2" }, "POST", "https://canvas.example.test/api/v1/courses/1/quizzes/2/submissions"],
            ["canvas_delete_page", { course_id: "1", page_url_or_id: "home" }, "DELETE", "https://canvas.example.test/api/v1/courses/1/pages/home"],
            ["canvas_update_my_settings", { manual_mark_as_read: true }, "PUT", "https://canvas.example.test/api/v1/users/self/settings"],
            ["canvas_post_submission_comment", { course_id: "1", assignment_id: "2", comment: "thanks" }, "PUT", "https://canvas.example.test/api/v1/courses/1/assignments/2/submissions/self"],
        ] as const;

        for (const [name, args, method, url] of issued) {
            canvasFetch.mockClear();
            const result = await enabled.client.callTool({ name, arguments: { ...args } });
            const headers = canvasFetch.mock.calls[0]?.[1]?.headers as Headers | undefined;
            expect({
                name,
                isError: result.isError === true,
                calls: canvasFetch.mock.calls.map((call) => `${call[1]?.method} ${call[0]}`),
                authorization: headers?.get("authorization") ?? null,
            }).toEqual({
                name,
                isError: false,
                calls: [`${method} ${url}`],
                authorization: "Bearer test-token",
            });
        }
    });
});

describe("read-only tool classification", () => {
    const READ_METHODS = new Set(["get", "getRaw", "getPaginated", "collectPaginated", "graphql"]);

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
        const modules = read("src/tools/index.ts").match(/^\s+\.\.\.\w+Tools,$/gm)?.length;
        expect(manifest).toContain(`**${allTools.length} tools across ${modules} source modules**`);
        expect(manifest).toContain(`only the ${readCount} \`canvas_get_*\``);
        expect(manifest).toContain(`The other ${writeCount} change Canvas state`);

        const readme = read("README.md");
        expect(readme).toContain(`lists all ${allTools.length} tools`);
        expect(readme).toContain(`its ${readCount} read tools`);
        expect(readme).toContain(`register the ${writeCount} tools`);
    });

    it("gives every tool a mocked-client test in tests/tools", () => {
        const dir = new URL("./tools/", import.meta.url);
        const tests = readdirSync(dir).map((file) => readFileSync(new URL(file, dir), "utf8")).join("\n");
        expect(names.filter((name) => !tests.includes(`"${name}"`))).toEqual([]);
    });

    it("accepts 64-bit decimal strings for every Canvas ID argument", () => {
        const id = "9007199254740993";
        const offenders: string[] = [];
        for (const tool of allTools) {
            if (!(tool.inputSchema instanceof z.ZodObject)) continue;
            for (const [key, field] of Object.entries(tool.inputSchema.shape as Record<string, z.ZodType>)) {
                if (!/(^|_)ids?$/.test(key)) continue;
                const value = key.endsWith("ids") ? [id] : id;
                const parsed = field.safeParse(value);
                if (!parsed.success || JSON.stringify(parsed.data) !== JSON.stringify(value)) {
                    offenders.push(`${tool.name}.${key}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it("matches SERVER_VERSION to package.json so a release tag can pass", () => {
        expect(SERVER_VERSION).toBe(JSON.parse(read("package.json")).version);
    });
});
