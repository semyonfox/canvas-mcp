import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
    hostHeaderValidation,
    localhostHostValidation,
    originValidation,
    toNodeHandler,
    type NodeIncomingMessageLike,
} from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { CanvasClient } from "./canvas/client.js";
import { type Config, requestedMode, requestedWrites, resolveCanvasCredentials } from "./config.js";
import { createCanvasMcpServer } from "./server.js";

interface HttpServerOptions {
    onError?: (error: Error) => void;
}

export interface CanvasHttpServer extends Server {
    closeMcpHandler(): Promise<void>;
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
    const value = req.headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
}

function requestOrigin(req: IncomingMessage): string | undefined {
    const origin = headerValue(req, "origin");
    if (!origin) return undefined;
    try {
        return new URL(origin).origin;
    } catch {
        return undefined;
    }
}

function originHostname(origin: string): string {
    const hostname = new URL(origin).hostname;
    return hostname.includes(":") ? `[${hostname}]` : hostname;
}

function setCorsHeaders(res: ServerResponse, origin: string): void {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-methods", "POST, OPTIONS");
    res.setHeader(
        "access-control-allow-headers",
        "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, X-Canvas-Token, X-Canvas-Domain",
    );
    res.setHeader("vary", "Origin");
}

// ADR-0001
// the SDK validates MCP metadata and protocol headers. Host and origin checks belong here
export function createCanvasHttpServer(cfg: Config, options: HttpServerOptions = {}): CanvasHttpServer {
    let configuredCanvas: CanvasClient | undefined;
    const handler = createMcpHandler(
        (ctx) => {
            // share the configured token's rate limit while keeping caller credentials within one exchange
            let canvas: CanvasClient | undefined;
            const getCanvasClient = (): CanvasClient => {
                if (!canvas) {
                    const credentials = resolveCanvasCredentials(ctx.requestInfo?.headers, cfg);
                    canvas = cfg.allowRequestCredentials
                        ? new CanvasClient(credentials)
                        : (configuredCanvas ??= new CanvasClient(credentials));
                }
                return canvas;
            };
            const url = ctx.requestInfo ? new URL(ctx.requestInfo.url) : undefined;
            return createCanvasMcpServer(getCanvasClient, {
                uploadRoots: cfg.uploadRoots,
                writes: url ? requestedWrites(url, cfg.writes) : cfg.writes,
                writesLimit: cfg.writes,
                mode: url ? requestedMode(url, cfg.mode) : cfg.mode,
                settings: "address",
            });
        },
        {
            // keep 2025 clients stateless too so credentials stay scoped to each request
            legacy: "stateless",
            responseMode: "auto",
            ...(options.onError ? { onerror: options.onError } : {}),
        },
    );
    const handleMcpRequest = toNodeHandler(
        handler,
        options.onError ? { onerror: options.onError } : {},
    );
    const validateHost = cfg.allowedHosts.length > 0
        ? hostHeaderValidation([...cfg.allowedHosts])
        : localhostHostValidation();
    const allowedOrigins = new Set(cfg.allowedOrigins);
    const validateOrigin = cfg.allowedOrigins.length > 0
        ? originValidation([...new Set(cfg.allowedOrigins.map(originHostname))])
        : undefined;

    const server = createServer(async (req, res) => {
        if (!validateHost(req, res)) return;
        if (validateOrigin && !validateOrigin(req, res)) return;

        const origin = requestOrigin(req);
        if (headerValue(req, "origin") && (!origin || !allowedOrigins.has(origin))) {
            writeJson(res, 403, { error: "Origin is not allowed." });
            return;
        }
        if (origin) setCorsHeaders(res, origin);

        // node passes on targets like "//" that URL rejects, and a throw in here ends the process
        const target = req.url ?? "/";
        const base = "http://canvas-mcp.local";
        if (!URL.canParse(target, base)) {
            writeJson(res, 400, { error: "Bad request." });
            return;
        }
        const url = new URL(target, base);
        if (req.method === "OPTIONS" && url.pathname === "/mcp") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method === "GET" && url.pathname === "/health") {
            writeJson(res, 200, { ok: true });
            return;
        }
        if (url.pathname !== "/mcp") {
            writeJson(res, 404, { error: "Not found." });
            return;
        }

        try {
            requestedMode(url, cfg.mode);
            requestedWrites(url, cfg.writes);
        } catch (error) {
            writeJson(res, 400, { error: error instanceof Error ? error.message : "Bad request." });
            return;
        }
        await handleMcpRequest(req as unknown as NodeIncomingMessageLike, res);
    });

    return Object.assign(server, {
        closeMcpHandler: () => handler.close(),
    });
}
