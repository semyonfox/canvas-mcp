import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it, vi } from "vitest";
import { loadConfig, type Config } from "../src/config.js";
import { createCanvasHttpServer, type CanvasHttpServer } from "../src/http.js";
import { isReadOnlyTool } from "../src/server.js";
import { allTools } from "../src/tools/index.js";

interface RunningServer {
    server: CanvasHttpServer;
    url: string;
}

async function startServer(cfg: Config): Promise<RunningServer> {
    const server = createCanvasHttpServer(cfg);
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, cfg.host, () => {
            server.off("error", reject);
            resolve();
        });
    });
    const address = server.address() as AddressInfo;
    return { server, url: `http://127.0.0.1:${address.port}` };
}

async function stopServer(server: CanvasHttpServer): Promise<void> {
    await server.closeMcpHandler();
    await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    });
}

async function requestWithHost(url: string, host: string): Promise<number> {
    const target = new URL(url);
    return new Promise((resolve, reject) => {
        const req = httpRequest(
            {
                protocol: target.protocol,
                hostname: target.hostname,
                port: target.port,
                path: target.pathname,
                headers: { host },
            },
            (res) => {
                res.resume();
                res.on("end", () => resolve(res.statusCode ?? 0));
            },
        );
        req.on("error", reject);
        req.end();
    });
}

describe("Canvas MCP HTTP shell", () => {
    it("serves a modern stateless MCP exchange before requiring Canvas credentials", async () => {
        const { server, url } = await startServer(loadConfig({}));
        const requests: Array<{ headers: Headers; body: string }> = [];
        const mcpFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
            const request = new Request(input, init);
            requests.push({ headers: new Headers(request.headers), body: await request.clone().text() });
            return fetch(request);
        };
        const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { fetch: mcpFetch });
        const client = new Client(
            { name: "canvas-mcp-http-test", version: "1.0.0" },
            { versionNegotiation: { mode: { pin: "2026-07-28" } } },
        );

        try {
            await client.connect(transport);
            expect(client.getProtocolEra()).toBe("modern");
            expect(client.getDiscoverResult()).toMatchObject({
                ttlMs: 300_000,
                cacheScope: "public",
                supportedVersions: expect.arrayContaining(["2026-07-28"]),
            });

            const tools = await client.listTools();
            expect(tools.tools).toContainEqual(expect.objectContaining({ name: "canvas_get_my_profile" }));

            const toolResult = await client.callTool({ name: "canvas_get_my_profile", arguments: {} });
            expect(toolResult).toMatchObject({ isError: true });
            expect(toolResult.content).toContainEqual(
                expect.objectContaining({ type: "text", text: expect.stringContaining("Canvas credentials missing") }),
            );

            expect(requests[0]?.headers.get("mcp-protocol-version")).toBe("2026-07-28");
            expect(requests[0]?.headers.get("mcp-method")).toBe("server/discover");
            expect(requests.every((request) => !request.headers.has("mcp-session-id"))).toBe(true);
            expect(requests.map((request) => JSON.parse(request.body).method)).not.toContain("initialize");
        } finally {
            await client.close();
            await stopServer(server);
        }
    });

    it("keeps the endpoint surface and browser origins constrained", async () => {
        const { server, url } = await startServer(
            loadConfig({ MCP_ALLOWED_ORIGINS: "https://client.example.test" }),
        );

        try {
            const health = await fetch(`${url}/health`);
            expect(health.status).toBe(200);
            await expect(health.json()).resolves.toEqual({ ok: true });

            expect((await fetch(`${url}/`)).status).toBe(404);
            expect((await fetch(`${url}/mcp`, { method: "OPTIONS" })).status).toBe(204);

            const allowedPreflight = await fetch(`${url}/mcp`, {
                method: "OPTIONS",
                headers: { origin: "https://client.example.test" },
            });
            expect(allowedPreflight.status).toBe(204);
            expect(allowedPreflight.headers.get("access-control-allow-origin")).toBe(
                "https://client.example.test",
            );
            expect(allowedPreflight.headers.get("access-control-allow-origin")).not.toBe("*");

            const rejectedOrigin = await fetch(`${url}/mcp`, {
                method: "OPTIONS",
                headers: { origin: "http://client.example.test" },
            });
            expect(rejectedOrigin.status).toBe(403);

            expect(await requestWithHost(`${url}/health`, "attacker.example.test")).toBe(403);
        } finally {
            await stopServer(server);
        }
    });

    it("caps concurrent Canvas requests across HTTP exchanges with the configured token", async () => {
        const { server, url } = await startServer(
            loadConfig({ CANVAS_API_TOKEN: "fixture-token", CANVAS_DOMAIN: "canvas.example.test" }),
        );
        const localFetch = globalThis.fetch;
        let active = 0;
        let peak = 0;
        const canvasFetch = vi.fn(async (request: Request) => {
            expect(request.headers.get("authorization")).toBe("Bearer fixture-token");
            active += 1;
            peak = Math.max(peak, active);
            await delay(100);
            active -= 1;
            return Response.json({ id: "1" });
        });
        vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            if (request.url === "https://canvas.example.test/api/v1/users/self/profile") return canvasFetch(request);
            if (new URL(request.url).origin === url) return localFetch(request);
            throw new Error(`Unexpected outbound request to ${new URL(request.url).origin}`);
        });
        const endpoint = new URL(`${url}/mcp`);
        const client = new Client({ name: "canvas-mcp-http-test", version: "1.0.0" });
        const call = { name: "canvas_get_my_profile", arguments: {} };

        try {
            await client.connect(new StreamableHTTPClientTransport(endpoint));
            const results = await Promise.all(Array.from({ length: 8 }, () => client.callTool(call)));
            for (const result of results) expect(result.structuredContent).toEqual({ result: { id: "1" } });
            expect(canvasFetch).toHaveBeenCalledTimes(8);
            expect(peak).toBe(4);

            const rejectedClient = new Client({ name: "canvas-mcp-http-test", version: "1.0.0" });
            try {
                await rejectedClient.connect(new StreamableHTTPClientTransport(endpoint, {
                    requestInit: { headers: { "x-canvas-token": "override", "x-canvas-domain": "canvas.example.test" } },
                }));
                await expect(rejectedClient.callTool(call)).resolves.toMatchObject({
                    isError: true,
                    content: expect.arrayContaining([
                        expect.objectContaining({
                            text: expect.stringContaining("Request-scoped Canvas credentials are disabled"),
                        }),
                    ]),
                });
                expect(canvasFetch).toHaveBeenCalledTimes(8);
            } finally {
                await rejectedClient.close();
            }
        } finally {
            vi.unstubAllGlobals();
            await client.close();
            await stopServer(server);
        }
    });

    it("retains the SDK's stateless legacy compatibility path without sessions", async () => {
        const { server, url } = await startServer(loadConfig({}));
        const headers = {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
        };

        try {
            const initialize = await fetch(`${url}/mcp`, {
                method: "POST",
                headers,
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "initialize",
                    params: {
                        protocolVersion: "2025-11-25",
                        capabilities: {},
                        clientInfo: { name: "legacy-http-test", version: "1.0.0" },
                    },
                }),
            });
            expect(initialize.status).toBe(200);
            expect(initialize.headers.get("mcp-session-id")).toBeNull();
            await expect(initialize.text()).resolves.toContain('"protocolVersion":"2025-11-25"');

            const tools = await fetch(`${url}/mcp`, {
                method: "POST",
                headers,
                body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
            });
            expect(tools.status).toBe(200);
            expect(tools.headers.get("mcp-session-id")).toBeNull();
            await expect(tools.text()).resolves.toContain('"name":"canvas_get_my_profile"');
        } finally {
            await stopServer(server);
        }
    });

    it("does not send write calls to Canvas unless writes are enabled", async () => {
        const credentials = {
            CANVAS_API_TOKEN: "fixture-token",
            CANVAS_DOMAIN: "canvas.example.test",
        };
        const writes = [
            ["canvas_submit_assignment", { course_id: "1", assignment_id: "2", submission_type: "online_text_entry", body: "answer" }],
            ["canvas_delete_file", { file_id: "9" }],
            ["canvas_send_conversation", { recipients: ["7"], body: "hello" }],
            ["canvas_grade_submission", { course_id: "1", assignment_id: "2", user_id: "3", posted_grade: "A" }],
            ["canvas_mark_module_item_read", { course_id: "1", module_id: "2", item_id: "3" }],
            ["canvas_upload_file", { target: "user", filename: "notes.txt", size: 4 }],
        ] as const;

        const { server, url } = await startServer(loadConfig(credentials));
        const localFetch = globalThis.fetch;
        const canvasFetch = vi.fn(async (request: Request) => {
            expect(request.headers.get("authorization")).toBe("Bearer fixture-token");
            return Response.json({
                id: "9",
                name: "Ada",
                deleted: true,
                upload_url: "https://canvas.example.test/files/slot",
                upload_params: {},
            });
        });
        vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            const origin = new URL(request.url).origin;
            if (origin === "https://canvas.example.test") return canvasFetch(request);
            if (origin === new URL(url).origin) return localFetch(request);
            throw new Error(`Unexpected outbound request to ${origin}`);
        });
        const client = new Client(
            { name: "canvas-mcp-http-test", version: "1.0.0" },
            { versionNegotiation: { mode: { pin: "2026-07-28" } } },
        );

        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
            const names = (await client.listTools()).tools.map((tool) => tool.name);
            expect(names).toHaveLength(allTools.filter(isReadOnlyTool).length);
            expect(names.filter((name) => !/^canvas_(get|list)_/.test(name))).toEqual([]);

            for (const [name, args] of writes) {
                let message = "";
                try {
                    const result = await client.callTool({ name, arguments: { ...args } });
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

            const profile = await client.callTool({ name: "canvas_get_my_profile", arguments: {} });
            expect(profile.isError).not.toBe(true);
            expect(canvasFetch.mock.calls.map((call) => `${call[0].method} ${call[0].url}`)).toEqual([
                "GET https://canvas.example.test/api/v1/users/self/profile",
            ]);
        } finally {
            vi.unstubAllGlobals();
            await client.close();
            await stopServer(server);
        }

        const enabled = await startServer(loadConfig({ ...credentials, CANVAS_ENABLE_WRITES: "true" }));
        const enabledFetch = globalThis.fetch;
        const enabledCanvas = vi.fn(async (request: Request) => {
            expect(request.headers.get("authorization")).toBe("Bearer fixture-token");
            return Response.json({ id: "9", deleted: true });
        });
        vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            const origin = new URL(request.url).origin;
            if (origin === "https://canvas.example.test") return enabledCanvas(request);
            if (origin === new URL(enabled.url).origin) return enabledFetch(request);
            throw new Error(`Unexpected outbound request to ${origin}`);
        });
        const writing = new Client(
            { name: "canvas-mcp-http-test", version: "1.0.0" },
            { versionNegotiation: { mode: { pin: "2026-07-28" } } },
        );
        try {
            await writing.connect(new StreamableHTTPClientTransport(new URL(`${enabled.url}/mcp`)));
            const result = await writing.callTool({ name: "canvas_delete_file", arguments: { file_id: "9" } });
            expect(result.isError).not.toBe(true);
            expect(enabledCanvas.mock.calls.map((call) => `${call[0].method} ${call[0].url}`)).toEqual([
                "DELETE https://canvas.example.test/api/v1/files/9",
            ]);
        } finally {
            vi.unstubAllGlobals();
            await writing.close();
            await stopServer(enabled.server);
        }
    });
});
