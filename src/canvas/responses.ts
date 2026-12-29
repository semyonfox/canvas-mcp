import { CanvasError } from "./errors.js";

// Node 22+ exposes the original token even after JSON.parse has rounded the number
function parseJson(text: string): unknown {
    return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
        if (typeof value === "number" && !Number.isSafeInteger(value)
            && (Number.isInteger(value) || !Number.isFinite(value))) {
            if (!context?.source) throw new Error("JSON source tokens are unavailable");
            return context.source;
        }
        return value;
    }) as unknown;
}

export async function readJsonOrNull<T>(res: Response): Promise<T | null> {
    if (res.status === 204 || res.status === 205) return null;
    let text: string;
    try {
        text = await res.text();
    } catch {
        throw new CanvasError(502, `Canvas answered with HTTP ${res.status} but the response body could not be read.`);
    }
    if (text.trim().length === 0) return null;
    try {
        return parseJson(text) as T;
    } catch {
        throw new CanvasError(502, "Canvas returned a response that is not valid JSON.");
    }
}

export async function safeBody(res: Response): Promise<unknown> {
    try {
        const text = await res.text();
        if (text.trim().length === 0) return undefined;
        try {
            return parseJson(text);
        } catch {
            return text;
        }
    } catch {
        return undefined;
    }
}
