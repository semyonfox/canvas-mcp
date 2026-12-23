import { CanvasError } from "./errors.js";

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
        return JSON.parse(text) as T;
    } catch {
        throw new CanvasError(502, "Canvas returned a response that is not valid JSON.");
    }
}

export async function safeBody(res: Response): Promise<unknown> {
    try {
        const text = await res.text();
        if (text.trim().length === 0) return undefined;
        try {
            return JSON.parse(text) as unknown;
        } catch {
            return text;
        }
    } catch {
        return undefined;
    }
}
