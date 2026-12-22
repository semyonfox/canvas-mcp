import { redactSecrets } from "../redact.js";

const MAX_ERROR_TEXT = 300;

export class CanvasError extends Error {
    readonly status: number;
    readonly canvasCode: string | undefined;
    readonly body: unknown;

    constructor(status: number, message: string, opts: { canvasCode?: string; body?: unknown } = {}) {
        super(message);
        this.name = "CanvasError";
        this.status = status;
        this.canvasCode = opts.canvasCode;
        this.body = opts.body;
    }
}

export function canvasFailureDetail(body: unknown): string | undefined {
    if (typeof body === "string") return cleanErrorText(body);
    return findCanvasMessage(body);
}

function cleanErrorText(value: string): string | undefined {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^<!doctype html|^<html[\s>]/i.test(trimmed)) return "Canvas returned an HTML error page.";
    const redacted = redactSecrets(trimmed);
    return redacted.length > MAX_ERROR_TEXT ? `${redacted.slice(0, MAX_ERROR_TEXT)}…` : redacted;
}

function findCanvasMessage(value: unknown, underErrors = false): string | undefined {
    if (typeof value === "string") return underErrors ? cleanErrorText(value) : undefined;
    if (!value || typeof value !== "object") return undefined;
    if (Array.isArray(value)) {
        for (const item of value) {
            const message = findCanvasMessage(item, underErrors);
            if (message) return message;
        }
        return undefined;
    }
    const record = value as Record<string, unknown>;
    for (const key of ["message", "error_description"]) {
        const message = textField(record[key]);
        if (message) return message;
    }
    if (typeof record.error === "string") return cleanErrorText(record.error);
    const nestedError = record.error ? findCanvasMessage(record.error, underErrors) : undefined;
    if (nestedError) return nestedError;
    if ("errors" in record) {
        const message = findCanvasMessage(record.errors, true);
        if (message) return message;
    }
    for (const nested of Object.values(record)) {
        if (!nested || (typeof nested !== "object" && !(underErrors && typeof nested === "string"))) continue;
        const message = findCanvasMessage(nested, underErrors);
        if (message) return message;
    }
    return undefined;
}

function textField(value: unknown): string | undefined {
    if (typeof value === "string") return cleanErrorText(value);
    return findCanvasMessage(value);
}

// undici reports only "fetch failed" and keeps the reason, such as ENOTFOUND for a mistyped domain, on cause
export function networkErrorText(error: Error, url: string): string {
    const cause = error.cause;
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
    return typeof code === "string" ? `${error.message} (${code} from ${new URL(url).host})` : error.message;
}

// canvas also answers 401 for missing permissions, so only hint when it rejects the token
export function tokenHint(status: number, message: string): string {
    return status === 401 && /invalid access token/i.test(message)
        ? " The token may be wrong, expired or revoked."
        : "";
}
