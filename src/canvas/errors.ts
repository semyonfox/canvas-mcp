import { redactSecrets } from "../redact.js";

const MAX_ERROR_TEXT = 300;
const MAX_FIELD_ERRORS = 3;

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

/** ends every message about a write that may have landed */
export const CHECK_CANVAS = "Check Canvas before retrying.";

/** an error's message, naming the tool that can tell whether an uncertain write went through */
export function failureText(error: unknown, checkWith?: string): string {
    const message = redactSecrets(error instanceof Error ? error.message : String(error));
    return checkWith ? message.replace(CHECK_CANVAS, `Call ${checkWith} to check before retrying.`) : message;
}

export function canvasFailureDetail(body: unknown): string | undefined {
    if (typeof body === "string") return cleanErrorText(body);
    return findCanvasMessage(body);
}

function cleanErrorText(value: string): string | undefined {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^<!doctype html|^<html[\s>]/i.test(trimmed)) return "Canvas returned an HTML error page.";
    return truncate(redactSecrets(trimmed));
}

function truncate(value: string): string {
    return value.length > MAX_ERROR_TEXT ? `${value.slice(0, MAX_ERROR_TEXT)}…` : value;
}

// Canvas validation bodies map attribute names to messages that are often just a code like "blank"
function fieldErrors(errors: object): string | undefined {
    if (["message", "error_description", "error"].some((key) => key in errors)) return undefined;
    const parts: string[] = [];
    for (const [field, value] of Object.entries(errors)) {
        const message = findCanvasMessage(value, true);
        if (message) parts.push(`${field}: ${message}`);
        if (parts.length === MAX_FIELD_ERRORS) break;
    }
    return parts.length > 0 ? truncate(parts.join("; ")) : undefined;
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
        const { errors } = record;
        const fields = errors && typeof errors === "object" && !Array.isArray(errors)
            ? fieldErrors(errors)
            : undefined;
        if (fields) return fields;
        const message = findCanvasMessage(errors, true);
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

/** what the caller can do about a refusal, as a sentence to follow canvas's own message */
export function nextStep(status: number, message: string, isWrite: boolean): string {
    // canvas also answers 401 for missing permissions, so only blame the token when it rejects the token
    if (status === 401 && /invalid access token/i.test(message)) {
        return " The token may be wrong, expired or revoked. Make a new one in Canvas under Account, Settings, then update it where this server is configured.";
    }
    if (status === 401 || status === 403) return " This account is not allowed to do that here, so retrying will not help.";
    if (status === 404) return " Either it does not exist or this account cannot see it. Check the ID with the matching list tool.";
    if (status === 429) return " Canvas is limiting requests. Wait a minute, then try again.";
    if (status < 500) return "";
    return isWrite
        ? ` Canvas itself had a problem, so the change may or may not have been applied. ${CHECK_CANVAS}`
        : " Canvas itself had a problem. Try again in a few minutes.";
}
