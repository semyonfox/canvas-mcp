import type { z } from "zod";
import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { CanvasClient } from "../canvas/client.js";
import type { WriteLevel } from "../write-levels.js";

interface ToolContext {
    canvas: CanvasClient;
    /** directories file_path uploads may read from; empty disables server-side paths */
    uploadRoots?: readonly string[];
}

interface ToolMetadata {
    title?: string;
    description: string;
    annotations?: ToolAnnotations;
    /** needs course staff or admin rights, so it is listed only when staff tools are turned on */
    staff?: true;
    /** an older name for what this tool does. It stays callable but is never listed */
    replacedBy?: string;
}

/** for a tool whose arguments decide what it changes */
export interface WriteRule<Args> {
    /** the lowest level that can use the tool at all */
    from: WriteLevel;
    /** the level these arguments need. Asked only when a level is off, and may read from Canvas */
    level: (args: Args, canvas: CanvasClient) => WriteLevel | Promise<WriteLevel>;
}

type ReadToolName = `canvas_get_${string}` | `canvas_list_${string}`;

// a tool named anything but get or list does not compile until it says which level it needs
type ToolAccess<Args> =
    | { name: ReadToolName; writes?: never; checkWith?: never }
    | {
        name: string;
        writes: WriteLevel | WriteRule<Args>;
        /** the read tool that shows whether a write went through, with any arguments worth naming. Left out when none can */
        checkWith?: ReadToolName;
    };

/** a tool whose handler takes exactly what its own schema produces */
export type TypedTool<Args> = ToolMetadata & ToolAccess<Args> & {
    inputSchema: z.ZodType<Args>;
    handler: (args: Args, ctx: ToolContext) => Promise<ToolResult>;
};

/** a tool in the registry, where tools with different arguments share one list */
export interface ToolDef extends ToolMetadata {
    name: string;
    writes?: WriteLevel | WriteRule<never>;
    checkWith?: ReadToolName;
    inputSchema: z.ZodType;
    /** takes never because the argument type is hidden here, so go through withTypes to call it */
    handler: (args: never, ctx: ToolContext) => Promise<ToolResult>;
    withTypes: <Result>(use: <Args>(tool: TypedTool<Args>) => Result) => Result;
}

function defineTool<Args>(tool: TypedTool<Args>): ToolDef {
    return { ...tool, withTypes: (use) => use(tool) };
}

export function defineTools<ArgsList extends readonly unknown[]>(
    ...tools: { [Index in keyof ArgsList]: TypedTool<ArgsList[Index]> }
): ToolDef[] {
    return tools.map((tool) => defineTool(tool));
}

export interface ToolResult {
    content: Array<{ type: "text"; text: string }>;
    isError?: boolean;
    structuredContent?: unknown;
}

export function textResult(text: string): ToolResult {
    return { content: [{ type: "text", text }] };
}

// keys Canvas attaches that no agent can use: course card image URLs on every
// planner item, and the signed LTI JWT on every assignment
const OMITTED_KEYS = new Set(["context_image", "secure_params"]);

function omitNoise(key: string, value: unknown): unknown {
    return OMITTED_KEYS.has(key) ? undefined : value;
}

// compact JSON: indentation alone was about a fifth of every response's tokens
export function jsonResult(value: unknown): ToolResult {
    const text = JSON.stringify(value, omitNoise) ?? "null";
    return {
        content: [{ type: "text", text }],
        structuredContent: JSON.parse(text) as unknown,
    };
}

export function jsonErrorResult(value: unknown): ToolResult {
    return { ...jsonResult(value), isError: true };
}
