import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { CanvasClient } from "./canvas/client.js";
import { CanvasCredentialsError } from "./config.js";
import { CanvasError } from "./canvas/errors.js";
import { allTools } from "./tools/index.js";
import type { ToolDef, ToolResult } from "./tools/types.js";

export const SERVER_NAME = "canvas-mcp";
export const SERVER_VERSION = "0.3.1";

export type CanvasClientProvider = () => CanvasClient;

const JSON_VALUE_SCHEMA = z.unknown();

const READ_ONLY_PREFIXES = ["canvas_get_", "canvas_list_"];
const DESTRUCTIVE_NAMES = new Set([
    "canvas_bulk_delete_announcements",
    "canvas_delete_announcement",
    "canvas_delete_assignment",
    "canvas_delete_calendar_event",
    "canvas_delete_conversation",
    "canvas_delete_discussion_topic",
    "canvas_delete_file",
    "canvas_delete_module",
    "canvas_delete_module_item",
    "canvas_delete_page",
    "canvas_delete_planner_note",
    "canvas_delete_quiz",
    "canvas_delete_quiz_question",
    "canvas_delete_rubric",
    "canvas_revert_page_revision",
]);

// the default server registers these prefixes only, so their handlers must never write to Canvas
export function isReadOnlyTool(tool: Pick<ToolDef, "name">): boolean {
    return READ_ONLY_PREFIXES.some((prefix) => tool.name.startsWith(prefix));
}

function humaniseToolName(name: string): string {
    return `Canvas: ${name
        .replace(/^canvas_/, "")
        .split("_")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ")}`;
}

function defaultAnnotations(tool: ToolDef): ToolAnnotations {
    const readOnly = isReadOnlyTool(tool);
    // only reads can declare destructiveHint false. An omitted hint preserves confirmation for writes
    const destructiveHint = readOnly
        ? false
        : DESTRUCTIVE_NAMES.has(tool.name)
            ? true
            : undefined;
    return {
        readOnlyHint: readOnly,
        ...(destructiveHint === undefined ? {} : { destructiveHint }),
        ...(readOnly ? { idempotentHint: true } : {}),
        // Every live tool sends a request to the tenant selected by the
        // deployment, which is external to the MCP host.
        openWorldHint: true,
        ...tool.annotations,
    };
}

function asMcpResult(result: ToolResult) {
    return {
        content: result.content,
        ...(result.structuredContent === undefined
            ? {}
            : { structuredContent: result.structuredContent }),
        ...(result.isError ? { isError: true } : {}),
    };
}

function errorResult(error: unknown) {
    if (error instanceof CanvasCredentialsError || error instanceof CanvasError) {
        return {
            content: [{ type: "text" as const, text: error.message }],
            isError: true,
        };
    }

    const message = error instanceof Error ? error.message : "Unexpected Canvas tool failure.";
    return { content: [{ type: "text" as const, text: message }], isError: true };
}

export interface CanvasMcpServerOptions {
    uploadRoots?: readonly string[];
    enableWrites?: boolean;
}

const READ_ONLY_INSTRUCTIONS =
    "Use Canvas tools to read Canvas LMS data. Canvas identifiers are strings to preserve 64-bit IDs. This server is read-only: tools that change Canvas are not registered unless the user sets CANVAS_ENABLE_WRITES=true.";
const READ_WRITE_INSTRUCTIONS =
    "Use Canvas tools to inspect or change Canvas LMS data. Canvas identifiers are strings to preserve 64-bit IDs. Mutating tools may affect live coursework, so confirm with the user before calling one.";

export function createCanvasMcpServer(
    getCanvasClient: CanvasClientProvider,
    options: CanvasMcpServerOptions = {},
): McpServer {
    const server = new McpServer(
        { name: SERVER_NAME, version: SERVER_VERSION },
        {
            capabilities: { tools: {} },
            instructions: options.enableWrites ? READ_WRITE_INSTRUCTIONS : READ_ONLY_INSTRUCTIONS,
            cacheHints: {
                "server/discover": { ttlMs: 300_000, cacheScope: "public" },
                "tools/list": { ttlMs: 300_000, cacheScope: "public" },
            },
        },
    );

    const tools = options.enableWrites ? allTools : allTools.filter(isReadOnlyTool);
    for (const tool of tools) {
        server.registerTool(
            tool.name,
            {
                title: tool.title ?? humaniseToolName(tool.name),
                description: tool.description,
                inputSchema: tool.inputSchema,
                outputSchema: JSON_VALUE_SCHEMA,
                annotations: defaultAnnotations(tool),
            },
            async (args) => {
                try {
                    const result = await tool.handler(args, {
                        canvas: getCanvasClient(),
                        uploadRoots: options.uploadRoots ?? [],
                    });
                    return asMcpResult(result);
                } catch (error) {
                    return errorResult(error);
                }
            },
        );
    }

    return server;
}
