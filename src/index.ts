#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { CanvasClient } from "./canvas/client.js";
import { type Config, loadConfig, resolveCanvasCredentials } from "./config.js";
import { createCanvasHttpServer } from "./http.js";
import { type LogLevel, writeLog } from "./log.js";
import { createCanvasMcpServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

const USAGE = `Usage: canvas-mcp [--http]

Runs the Canvas MCP server. With no flag it speaks MCP over stdio, which is
what Claude Code, Claude Desktop and Codex expect. --http serves MCP at
http://HOST:PORT/mcp instead.

Environment:
  CANVAS_API_TOKEN       your Canvas personal access token
  CANVAS_DOMAIN          your Canvas hostname, e.g. your-school.instructure.com
  CANVAS_ENABLE_WRITES   how far changes to Canvas may go (default false):
                           false       read-only
                           personal    your own planner, calendar, files, settings
                           coursework  also submissions, quizzes, posts, messages
                           teaching    also grading, course content and admin
                           true        the same as teaching
  CANVAS_MODE            student (default), or teacher to also list the teaching
                         and admin tools
  LOG_LEVEL              debug, info, warn or error (default info)
  HOST, PORT             --http listen address (default 127.0.0.1:3001)

The README lists every setting: https://github.com/semyonfox/canvas-mcp#configuration
`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(USAGE);
    process.exit(0);
}
const unknown = args.filter((arg) => arg !== "--http");
if (unknown.length > 0) {
    process.stderr.write(`Unknown argument: ${unknown.join(" ")}\n\n${USAGE}`);
    process.exit(2);
}

let cfg: Config;
try {
    cfg = loadConfig();
} catch (error) {
    process.stderr.write(`canvas-mcp: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
}

// stdout carries the protocol in stdio mode, so logs always go to stderr
function log(level: LogLevel, event: Record<string, unknown>): void {
    writeLog(level, event, cfg.logLevel);
}

if (args.includes("--http")) {
    startHttp();
} else {
    startStdio();
}

function startStdio(): void {
    // one client for the whole session so its request limiter covers every tool call
    let canvas: CanvasClient | undefined;
    const getCanvasClient = (): CanvasClient => {
        canvas ??= new CanvasClient(resolveCanvasCredentials(undefined, cfg));
        return canvas;
    };
    serveStdio(
        () => createCanvasMcpServer(getCanvasClient, {
            uploadRoots: cfg.uploadRoots,
            writes: cfg.writes,
            mode: cfg.mode,
        }),
        { onerror: (error) => log("error", { msg: "MCP stdio error", error: error.message }) },
    );
    log("info", {
        msg: "canvas-mcp ready on stdio",
        name: SERVER_NAME,
        version: SERVER_VERSION,
        mode: cfg.mode,
        writes: cfg.writes,
        credentials: cfg.canvasDomain ? "configured" : "missing",
    });
    if (!cfg.canvasDomain) {
        log("warn", { msg: "CANVAS_API_TOKEN and CANVAS_DOMAIN are not set, so every tool call will fail" });
    }
}

function startHttp(): void {
    const http = createCanvasHttpServer(cfg, {
        onError: (error) => log("error", { msg: "MCP request failed", error: error.message }),
    });

    http.listen(cfg.port, cfg.host, () => {
        log("info", {
            msg: "canvas-mcp listening",
            name: SERVER_NAME,
            version: SERVER_VERSION,
            host: cfg.host,
            port: cfg.port,
            mcpEndpoint: "/mcp",
            mode: cfg.mode,
            writes: cfg.writes,
            credentials: cfg.canvasDomain ? "server-default" : "none",
        });
    });

    let shuttingDown = false;

    function shutdown(signal: string): void {
        if (shuttingDown) return;
        shuttingDown = true;
        log("info", { msg: "shutting down", signal });
        void http.closeMcpHandler()
            .catch((error: unknown) => {
                const message = error instanceof Error ? error.message : String(error);
                log("error", { msg: "failed to close MCP handler", error: message });
            })
            .finally(() => http.close(() => process.exit(0)));
        setTimeout(() => process.exit(1), 10_000).unref();
    }

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}
