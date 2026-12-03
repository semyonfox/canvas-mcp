import type { z } from "zod";
import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { CanvasClient } from "../canvas/client.js";

export interface ToolContext {
    canvas: CanvasClient;
    /** directories file_path uploads may read from; empty disables server-side paths */
    uploadRoots?: readonly string[];
}

// The registry stores heterogeneous Zod schemas. Keep its erased boundary as
// `any` so individual tool modules retain their contextual argument types
// under Zod 4 rather than collapsing every handler argument to `unknown`.
export interface ToolDef<Schema extends z.ZodType = z.ZodType<any>> {
    name: string;
    title?: string;
    description: string;
    annotations?: ToolAnnotations;
    inputSchema: Schema;
    handler: (args: z.infer<Schema>, ctx: ToolContext) => Promise<ToolResult>;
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
