import { isSpecType, McpServer, type Tool, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CanvasClient } from "./canvas/client.js";
import type { CanvasMode } from "./config.js";
import { type AccessSettings, levelRefusal, serverInstructions } from "./instructions.js";
import { redactSecrets } from "./redact.js";
import { allTools } from "./tools/index.js";
import { textResult, type ToolDef, type ToolResult, type TypedTool } from "./tools/types.js";
import { allowsWrites, type WriteSetting } from "./write-levels.js";

export const SERVER_NAME = "canvas-mcp";
export const SERVER_VERSION = "0.5.0";

type CanvasClientProvider = () => CanvasClient;

const JSON_VALUE_SCHEMA = z.unknown();

const DESTRUCTIVE_NAME = /^canvas_(bulk_)?(delete|revert)_/;

/** a tool that declares no write level. Only canvas_get_* and canvas_list_* names may leave it out */
export function isReadOnlyTool(tool: Pick<ToolDef, "writes">): boolean {
    return tool.writes === undefined;
}

/** whether a tool is registered at one write setting, though some of its arguments may still need more */
export function isAvailableTool(tool: Pick<ToolDef, "writes">, writes: WriteSetting): boolean {
    if (tool.writes === undefined) return true;
    return allowsWrites(writes, typeof tool.writes === "string" ? tool.writes : tool.writes.from);
}

function humaniseToolName(name: string): string {
    return `Canvas: ${name
        .replace(/^canvas_/, "")
        .split("_")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ")}`;
}

function defaultAnnotations(tool: Pick<ToolDef, "name" | "writes" | "annotations">): ToolAnnotations {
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

function toolMetadata(tool: Pick<ToolDef, "name" | "writes" | "title" | "description" | "annotations">) {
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

export interface CanvasMcpServerOptions extends Partial<AccessSettings> {
    uploadRoots?: readonly string[];
}

// at the teaching level every argument is allowed, so nothing extra is read from Canvas
async function refusal<Args>(
    { writes: rule }: TypedTool<Args>,
    args: Args,
    canvas: CanvasClient,
    access: AccessSettings,
): Promise<ToolResult | undefined> {
    if (typeof rule !== "object" || access.writes === "teaching") return undefined;
    const needed = await rule.level(args, canvas);
    if (allowsWrites(access.writes, needed)) return undefined;
    return { ...textResult(levelRefusal(needed, access)), isError: true };
}

/** what clients see in tools/list. Every other registered tool still answers when called by name */
export function isListedTool(tool: ToolDef, mode: CanvasMode = "student"): boolean {
    return tool.replacedBy === undefined && (tool.staff !== true || mode === "teacher");
}

export function createCanvasMcpServer(
    getCanvasClient: CanvasClientProvider,
    options: CanvasMcpServerOptions = {},
): McpServer {
    const writes = options.writes ?? "off";
    const access: AccessSettings = {
        mode: options.mode ?? "student",
        writes,
        writesLimit: options.writesLimit ?? writes,
        settings: options.settings ?? "environment",
    };
    const server = new McpServer(
        { name: SERVER_NAME, version: SERVER_VERSION },
        {
            capabilities: { tools: {} },
            instructions: serverInstructions(access),
            // private, because each caller picks a mode and a shared cache would hand one person's list to another
            cacheHints: {
                "server/discover": { ttlMs: 300_000, cacheScope: "private" },
                "tools/list": { ttlMs: 300_000, cacheScope: "private" },
            },
        },
    );

    const tools = allTools.filter((tool) => isAvailableTool(tool, writes));
    for (const { withTypes } of tools) {
        withTypes((tool) => server.registerTool(
            tool.name,
            { ...toolMetadata(tool), inputSchema: tool.inputSchema, outputSchema: JSON_VALUE_SCHEMA },
            async (args) => {
                try {
                    const canvas = getCanvasClient();
                    const refused = await refusal(tool, args, canvas, access);
                    if (refused) return asMcpResult(refused);
                    const result = await tool.handler(args, {
                        canvas,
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
    const listed = tools.filter((tool) => isListedTool(tool, access.mode));
    server.server.setRequestHandler("tools/list", () => ({ tools: listed.map(toolDefinition) }));
    return server;
}
