import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { vi } from "vitest";
import { CanvasClient } from "../../src/canvas/client.js";
import { createCanvasMcpServer, type CanvasMcpServerOptions } from "../../src/server.js";

interface CapturedRequest {
    headers: Headers;
    body: string;
}

export async function createModernClient(canvasFetch = vi.fn(), options: CanvasMcpServerOptions = {}) {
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
