import { isSpecType, McpServer, type Tool, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CanvasClient } from "./canvas/client.js";
import type { CanvasMode } from "./config.js";
import { redactSecrets } from "./redact.js";
import { allTools } from "./tools/index.js";
import type { ToolDef, ToolResult } from "./tools/types.js";

export const SERVER_NAME = "canvas-mcp";
export const SERVER_VERSION = "0.4.0";

export type CanvasClientProvider = () => CanvasClient;

const JSON_VALUE_SCHEMA = z.unknown();

const READ_ONLY_PREFIXES = ["canvas_get_", "canvas_list_"];
const DESTRUCTIVE_NAME = /^canvas_(bulk_)?(delete|revert)_/;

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

function defaultAnnotations(tool: Pick<ToolDef, "name" | "annotations">): ToolAnnotations {
    const readOnly = isReadOnlyTool(tool);
    // only reads can declare destructiveHint false. An omitted hint preserves confirmation for writes
    const destructiveHint = readOnly
        ? false
        : DESTRUCTIVE_NAME.test(tool.name)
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

function toolMetadata(tool: Pick<ToolDef, "name" | "title" | "description" | "annotations">) {
    return {
        title: tool.title ?? humaniseToolName(tool.name),
        description: tool.description,
        annotations: defaultAnnotations(tool),
    };
}

function toolDefinition(tool: ToolDef): Tool {
    const definition: unknown = {
        name: tool.name,
        ...toolMetadata(tool),
        inputSchema: { ...z.toJSONSchema(tool.inputSchema, { io: "input" }), type: "object" },
        outputSchema: z.toJSONSchema(JSON_VALUE_SCHEMA),
    };
    if (!isSpecType.Tool(definition)) throw new Error(`${tool.name} has a schema MCP cannot list.`);
    return definition;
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
    const message = redactSecrets(
        error instanceof Error ? error.message : "Unexpected Canvas tool failure.",
    );
    return {
        content: [{ type: "text" as const, text: message }],
        isError: true,
    };
}

export interface CanvasMcpServerOptions {
    uploadRoots?: readonly string[];
    enableWrites?: boolean;
    mode?: CanvasMode;
    /** where this server's users change the mode, so the instructions can tell them */
    modeSetting?: "environment" | "address";
}

/** what clients see in tools/list. Every other registered tool still answers when called by name */
export function isListedTool(tool: ToolDef, mode: CanvasMode = "student"): boolean {
    return tool.replacedBy === undefined && (tool.staff !== true || mode === "teacher");
}

const READ_ONLY_INSTRUCTIONS =
    "Use Canvas tools to read Canvas LMS data. Canvas identifiers are strings to preserve 64-bit IDs. This server is read-only: tools that change Canvas are not registered unless the user sets CANVAS_ENABLE_WRITES=true.";
const READ_WRITE_INSTRUCTIONS =
    "Use Canvas tools to inspect or change Canvas LMS data. Canvas identifiers are strings to preserve 64-bit IDs. Mutating tools may affect live coursework, so confirm with the user before calling one.";

function modeInstructions(mode: CanvasMode, setting: "environment" | "address"): string {
    const switchTo = (other: CanvasMode) => setting === "address"
        ? `end this server's address with ?mode=${other} in their MCP settings and reconnect. That changes only their own connection`
        : `set CANVAS_MODE=${other} where this server is configured and restart it`;
    return mode === "teacher"
        ? ` This server is in teacher mode, which lists the student, teaching and admin tools. Canvas still decides what this account may do. For the shorter student list, the user can ${switchTo("student")}.`
        : ` This server is in student mode. It also has tools for teaching and administering courses, which are not listed. If the user needs them, tell them to ${switchTo("teacher")}. Every student tool stays, and Canvas still decides what their account may do.`;
}

export function createCanvasMcpServer(
    getCanvasClient: CanvasClientProvider,
    options: CanvasMcpServerOptions = {},
): McpServer {
    const server = new McpServer(
        { name: SERVER_NAME, version: SERVER_VERSION },
        {
            capabilities: { tools: {} },
            instructions: (options.enableWrites ? READ_WRITE_INSTRUCTIONS : READ_ONLY_INSTRUCTIONS)
                + modeInstructions(options.mode ?? "student", options.modeSetting ?? "environment"),
            // private, because each caller picks a mode and a shared cache would hand one person's list to another
            cacheHints: {
                "server/discover": { ttlMs: 300_000, cacheScope: "private" },
                "tools/list": { ttlMs: 300_000, cacheScope: "private" },
            },
        },
    );

    const tools = options.enableWrites ? allTools : allTools.filter(isReadOnlyTool);
    for (const { withTypes } of tools) {
        withTypes((tool) => server.registerTool(
            tool.name,
            { ...toolMetadata(tool), inputSchema: tool.inputSchema, outputSchema: JSON_VALUE_SCHEMA },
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
        ));
    }

    // McpServer can only hide a tool by refusing calls to it too, so the list is built here
    const listed = tools.filter((tool) => isListedTool(tool, options.mode));
    server.server.setRequestHandler("tools/list", () => ({ tools: listed.map(toolDefinition) }));
    return server;
}
