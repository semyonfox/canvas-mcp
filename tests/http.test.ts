import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it, vi } from "vitest";
import { loadConfig, type Config } from "../src/config.js";
import { createCanvasHttpServer, type CanvasHttpServer } from "../src/http.js";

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
                cacheScope: "private",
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

    it("offers write tools over HTTP only when CANVAS_ENABLE_WRITES is true", async () => {
        for (const env of [{}, { CANVAS_ENABLE_WRITES: "true" }]) {
            const { server, url } = await startServer(loadConfig(env));
            const client = new Client({ name: "canvas-mcp-http-test", version: "1.0.0" });
            try {
                await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
                const names = (await client.listTools()).tools.map((tool) => tool.name);
                expect(names).toContain("canvas_get_my_profile");
                expect(names.includes("canvas_delete_file")).toBe("CANVAS_ENABLE_WRITES" in env);
            } finally {
                await client.close();
                await stopServer(server);
            }
        }
    });

    it("lets each caller pick a mode in the address without changing anyone else's", async () => {
        const { server, url } = await startServer(loadConfig({
            CANVAS_ENABLE_WRITES: "true",
            CANVAS_ALLOW_REQUEST_CREDENTIALS: "true",
            CANVAS_ALLOWED_DOMAINS: "canvas.example.test",
        }));
        const connect = async (query: string) => {
            const client = new Client({ name: "canvas-mcp-http-test", version: "1.0.0" });
            await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp${query}`)));
            return client;
        };
        const clients = await Promise.all(["", "?mode=teacher", "?mode=student"].map(connect));

        try {
            const lists = await Promise.all(Array.from({ length: 9 }, async (_, call) => {
                const { tools } = await clients[call % 3].listTools();
                return { teacher: call % 3 === 1, tools };
            }));
            for (const { teacher, tools } of lists) {
                expect(tools.some((tool) => tool.name === "canvas_grade_submission")).toBe(teacher);
                // clients ask the person before a tool that isn't marked read-only
                const changes = tools.filter((tool) => !/^canvas_(get|list)_/.test(tool.name));
                expect(changes.every((tool) => tool.annotations?.readOnlyHint === false && tool.annotations.destructiveHint !== false)).toBe(true);
            }
            expect(clients[0].getInstructions()).toContain("?mode=teacher");
            expect(clients[1].getInstructions()).toContain("?mode=student");

            const wrong = await fetch(`${url}/mcp?mode=admin`, { method: "POST" });
            expect(wrong.status).toBe(400);
            await expect(wrong.json()).resolves.toEqual({ error: expect.stringContaining("?mode=teacher") });
        } finally {
            await Promise.all(clients.map((client) => client.close()));
            await stopServer(server);
        }
    });

    it("lets a caller lower their own writes in the address and refuses to raise them", async () => {
        const { server, url } = await startServer(loadConfig({ CANVAS_ENABLE_WRITES: "coursework", CANVAS_MODE: "teacher" }));
        const connect = async (query: string) => {
            const client = new Client({ name: "canvas-mcp-http-test", version: "1.0.0" });
            await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp${query}`)));
            return client;
        };
        const clients = await Promise.all(["", "?writes=personal", "?writes=false"].map(connect));

        try {
            const [owner, personal, readOnly] = await Promise.all(clients.map(async (client) =>
                (await client.listTools()).tools.map((tool) => tool.name)));
            expect(owner).toContain("canvas_submit_assignment");
            expect(owner).not.toContain("canvas_grade_submission");
            expect(personal).toContain("canvas_create_planner_note");
            expect(personal).not.toContain("canvas_submit_assignment");
            expect(readOnly?.every((name) => /^canvas_(get|list)_/.test(name))).toBe(true);
            await expect(clients[1]?.callTool({ name: "canvas_submit_assignment", arguments: {} })).rejects.toThrow("not found");

            // each person is sent to the setting that would work for them
            expect(clients[0]?.getInstructions()).toContain("whoever runs this server has to set CANVAS_ENABLE_WRITES to teaching");
            expect(clients[1]?.getInstructions()).toContain("?mode=teacher&writes=coursework");
            expect(clients[1]?.getInstructions()).toContain("?mode=student&writes=personal");

            const wider = await fetch(`${url}/mcp?writes=teaching`, { method: "POST" });
            expect(wider.status).toBe(400);
            await expect(wider.json()).resolves.toEqual({ error: expect.stringContaining("only up to coursework") });
        } finally {
            await Promise.all(clients.map((client) => client.close()));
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

            expect(await requestWithHost(`${url}/health`, "attacker.example.test")).toBeGreaterThanOrEqual(400);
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
});
