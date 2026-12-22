import { z } from "zod";
import { CanvasError, canvasFailureDetail, networkErrorText, tokenHint } from "./errors.js";
import { canonicalCanvasUrl, pageIdentity, parseNextLink } from "./pagination.js";
import { backoffMs, isRetryableNetworkError, isServerError, isThrottled, retryDelayMs, sleep } from "./retry.js";
import { redactSecrets } from "../redact.js";

export type FetchLike = typeof fetch;

export interface CanvasClientOptions {
    domain: string;
    token: string;
    fetch?: FetchLike;
    timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 300_000;
const CANVAS_ACCEPT_HEADER = "application/json+canvas-string-ids";
const MAX_READ_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 200;
// Canvas throttles per token with a leaky bucket, and parallel requests drain it fastest
const MAX_CONCURRENT_REQUESTS = 4;
const MAX_THROTTLE_RETRIES = 3;
const THROTTLE_RETRY_BASE_DELAY_MS = 1_000;
const LOW_RATE_LIMIT_REMAINING = 100;
const LOW_RATE_LIMIT_PAUSE_MS = 1_000;

export interface UploadFile {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
    contentType?: string;
}

export interface UploadOptions {
    parentFolderPath?: string;
    onDuplicate?: "overwrite" | "rename";
}

export interface UploadSlot {
    upload_url: string;
    upload_params: Record<string, string>;
    file_param: string;
}

export interface UploadedFile {
    id: string;
    display_name?: string;
    filename?: string;
    size?: number;
    "content-type"?: string;
    upload_status?: string;
}

const uploadSlotSchema = z.object({
    upload_url: z.string().url(),
    upload_params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
    file_param: z.string().optional(),
});

const uploadedFileSchema = z.looseObject({
    id: z.union([z.string(), z.number()]).transform(String),
    display_name: z.string().optional(),
    filename: z.string().optional(),
    size: z.number().optional(),
    "content-type": z.string().optional(),
    upload_status: z.string().optional(),
});

type QueryValue = string | number | boolean | undefined | null | Array<string | number | boolean>;
export type Query = Record<string, QueryValue>;

export class CanvasClient {
    private readonly baseUrl: string;
    private readonly baseOrigin: string;
    private readonly token: string;
    private readonly fetchImpl: FetchLike;
    private readonly timeoutMs: number;
    private activeRequests = 0;
    private readonly waitingRequests: Array<() => void> = [];
    private pauseUntil = 0;

    constructor(opts: CanvasClientOptions) {
        this.baseUrl = `https://${opts.domain}`;
        this.baseOrigin = new URL(this.baseUrl).origin;
        this.token = opts.token;
        this.fetchImpl = opts.fetch ?? fetch;
        this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    }

    async get<T>(path: string, query?: Query): Promise<T | null> {
        const res = await this.request(path, { method: "GET", ...(query !== undefined ? { query } : {}) });
        return readJsonOrNull<T>(res);
    }

    async post<T>(path: string, body?: unknown): Promise<T | null> {
        const res = await this.request(path, { method: "POST", ...(body !== undefined ? { body } : {}) });
        return readJsonOrNull<T>(res);
    }

    async put<T>(path: string, body?: unknown): Promise<T | null> {
        const res = await this.request(path, { method: "PUT", ...(body !== undefined ? { body } : {}) });
        return readJsonOrNull<T>(res);
    }

    async patch<T>(path: string, body?: unknown): Promise<T | null> {
        const res = await this.request(path, { method: "PATCH", ...(body !== undefined ? { body } : {}) });
        return readJsonOrNull<T>(res);
    }

    async delete<T>(path: string, body?: unknown): Promise<T | null> {
        const res = await this.request(path, { method: "DELETE", ...(body !== undefined ? { body } : {}) });
        return readJsonOrNull<T>(res);
    }

    async getRaw(path: string, query?: Query): Promise<Response> {
        return this.request(path, { method: "GET", ...(query !== undefined ? { query } : {}) });
    }

    // Canvas reports GraphQL query errors in a successful HTTP response
    async graphql(query: string, variables: Record<string, unknown> = {}): Promise<unknown> {
        // only queries go through here, so a server error is as safe to retry as a GET
        const res = await this.request("/api/graphql", {
            method: "POST",
            body: { query, variables },
            retryServerErrors: true,
        });
        const body = await readJsonOrNull<{ data?: unknown; errors?: unknown }>(res);
        if (body && Array.isArray(body.errors) && body.errors.length > 0) {
            const message = canvasFailureDetail(body.errors) ?? "unknown error";
            throw new CanvasError(502, `Canvas GraphQL query failed: ${message}`, { body: body.errors });
        }
        return body?.data ?? null;
    }

    // ADR-0002
    async requestUploadSlot(
        initPath: string,
        file: { name: string; size: number; contentType?: string },
        opts: UploadOptions = {},
    ): Promise<UploadSlot> {
        const raw = await this.post(initPath, {
            name: file.name,
            size: file.size,
            ...(file.contentType ? { content_type: file.contentType } : {}),
            ...(opts.parentFolderPath ? { parent_folder_path: opts.parentFolderPath } : {}),
            ...(opts.onDuplicate ? { on_duplicate: opts.onDuplicate } : {}),
        });
        const parsed = uploadSlotSchema.safeParse(raw);
        if (!parsed.success) {
            throw new CanvasError(502, "Canvas did not return a usable upload_url and upload_params.");
        }
        const url = new URL(parsed.data.upload_url);
        if (url.protocol !== "https:") {
            throw new CanvasError(502, "Canvas returned a non-HTTPS upload_url.");
        }
        return {
            upload_url: parsed.data.upload_url,
            upload_params: Object.fromEntries(
                Object.entries(parsed.data.upload_params).map(([k, v]) => [k, String(v)]),
            ),
            file_param: parsed.data.file_param ?? "file",
        };
    }

    // ADR-0002
    async uploadFile(initPath: string, file: UploadFile, opts: UploadOptions = {}): Promise<UploadedFile> {
        const slot = await this.requestUploadSlot(
            initPath,
            {
                name: file.name,
                size: file.bytes.byteLength,
                ...(file.contentType ? { contentType: file.contentType } : {}),
            },
            opts,
        );

        // the signed params must be sent unchanged with the file field last
        const form = new FormData();
        for (const [key, value] of Object.entries(slot.upload_params)) form.append(key, value);
        form.append(
            slot.file_param,
            new Blob([file.bytes], file.contentType ? { type: file.contentType } : {}),
            file.name,
        );

        // no bearer token here: upload_url is often a third-party storage host
        const res = await this.fetchImpl(slot.upload_url, {
            method: "POST",
            body: form,
            redirect: "manual",
            signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        });

        const uploaded = await this.confirmUpload(res, slot.upload_url);
        if (uploaded.size !== undefined && uploaded.size !== file.bytes.byteLength) {
            throw new CanvasError(
                502,
                `Canvas recorded file ${uploaded.id} as ${uploaded.size} bytes but ${file.bytes.byteLength} were uploaded.`,
            );
        }
        return uploaded;
    }

    async confirmUploadLocation(location: string): Promise<UploadedFile> {
        const res = await this.requestAbsolute(location, "upload confirmation");
        return parseUploadedFile(await readJsonOrNull<unknown>(res));
    }

    private async confirmUpload(res: Response, uploadUrl: string): Promise<UploadedFile> {
        const location = res.headers.get("location");
        if (res.status >= 300 && res.status < 400) {
            await res.body?.cancel();
            if (!location) throw new CanvasError(502, "Canvas upload redirect had no Location header.");
            return this.confirmUploadLocation(new URL(location, uploadUrl).toString());
        }
        if (!res.ok) {
            // storage error bodies can echo signed fields, so keep them out of the message
            await res.body?.cancel();
            throw new CanvasError(res.status, `Canvas file upload to storage failed with HTTP ${res.status}.`);
        }
        const body = await readJsonOrNull<unknown>(res).catch(() => null);
        if (body && typeof body === "object" && "id" in body) return parseUploadedFile(body);
        if (location) return this.confirmUploadLocation(new URL(location, uploadUrl).toString());
        throw new CanvasError(502, "Canvas upload succeeded but returned neither file JSON nor a Location.");
    }

    async *getPaginated<T>(path: string, query?: Query): AsyncIterable<T[]> {
        yield* this.pages(path, query, arrayPage<T>);
    }

    async collectPaginated<T>(path: string, query?: Query, field?: string): Promise<T[]> {
        const all: T[] = [];
        const read = field === undefined ? arrayPage<T> : (body: unknown) => fieldPage<T>(body, field);
        for await (const batch of this.pages(path, query, read)) all.push(...batch);
        return all;
    }

    private async *pages<T>(path: string, query: Query | undefined, read: (body: unknown) => T[]): AsyncIterable<T[]> {
        let res = await this.request(path, { method: "GET", ...(query !== undefined ? { query } : {}) });
        const first = this.canvasUrl(this.buildUrl(path, query), "pagination link");
        const visited = new Set([pageIdentity(first)]);
        while (true) {
            const body = await readJsonOrNull<unknown>(res);
            if (body === null) return;
            yield read(body);
            const next = parseNextLink(res.headers.get("link"));
            if (!next) return;
            const url = this.canvasUrl(next, "pagination link");
            const identity = pageIdentity(url);
            if (visited.has(identity)) throw new CanvasError(502, "Canvas pagination link repeats a previous page.");
            visited.add(identity);
            res = await this.requestAbsolute(url.toString(), "pagination link");
        }
    }

    private async requestAbsolute(url: string, label: string): Promise<Response> {
        const target = this.canvasUrl(url, label).toString();
        const headers = new Headers({ authorization: `Bearer ${this.token}`, accept: CANVAS_ACCEPT_HEADER });
        const init = (): RequestInit => ({ method: "GET", headers, signal: AbortSignal.timeout(this.timeoutMs) });
        const res = await this.fetchWithRetries(target, init, true);
        if (!res.ok) {
            throw await this.toCanvasError(res, `${label} fetch`);
        }
        return res;
    }

    private async request(
        path: string,
        opts: { method: string; query?: Query; body?: unknown; retryServerErrors?: boolean },
    ): Promise<Response> {
        const url = this.buildUrl(path, opts.query);
        const headers = new Headers({
            authorization: `Bearer ${this.token}`,
            accept: CANVAS_ACCEPT_HEADER,
        });
        if (opts.body !== undefined) headers.set("content-type", "application/json");

        const init = (): RequestInit => ({
            method: opts.method,
            headers,
            signal: AbortSignal.timeout(this.timeoutMs),
            ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        });

        // a 5xx write may already have been applied, so only reads retry it
        const res = await this.fetchWithRetries(url, init, opts.retryServerErrors ?? opts.method === "GET");

        if (!res.ok) {
            throw await this.toCanvasError(res, `${opts.method} ${path}`);
        }
        return res;
    }

    private async fetchWithRetries(
        url: string,
        init: () => RequestInit,
        retryServerErrors: boolean,
    ): Promise<Response> {
        let throttleAttempts = 0;
        let serverAttempts = 0;
        for (;;) {
            let res: Response;
            try {
                res = await this.send(url, init);
            } catch (error) {
                if (!retryServerErrors || serverAttempts >= MAX_READ_RETRIES || !isRetryableNetworkError(error)) {
                    const detail = error instanceof Error ? redactSecrets(networkErrorText(error, url)) : "";
                    const summary = retryServerErrors
                        ? "Canvas request failed before a response."
                        : "Canvas did not answer, so this change may or may not have been applied. Check Canvas before retrying.";
                    throw new CanvasError(502, `${summary}${detail ? ` ${detail}` : ""}`);
                }
                serverAttempts += 1;
                await sleep(backoffMs(serverAttempts - 1, RETRY_BASE_DELAY_MS));
                continue;
            }
            // Canvas refuses a throttled request before running it, so even a write is safe to resend
            if (await isThrottled(res)) {
                await res.body?.cancel();
                if (throttleAttempts >= MAX_THROTTLE_RETRIES) {
                    throw new CanvasError(
                        429,
                        "Canvas rate limit still exceeded after retries. Wait a minute before trying again.",
                        { canvasCode: "rate_limited" },
                    );
                }
                throttleAttempts += 1;
                await sleep(retryDelayMs(res, throttleAttempts - 1, THROTTLE_RETRY_BASE_DELAY_MS));
                continue;
            }
            if (!retryServerErrors || !isServerError(res.status) || serverAttempts >= MAX_READ_RETRIES) return res;
            serverAttempts += 1;
            await res.body?.cancel();
            await sleep(retryDelayMs(res, serverAttempts - 1, RETRY_BASE_DELAY_MS));
        }
    }

    // route Canvas API traffic through one queue per client to avoid flooding the tenant
    private async send(url: string, init: () => RequestInit): Promise<Response> {
        await this.acquireRequestSlot();
        try {
            const pause = this.pauseUntil - Date.now();
            if (pause > 0) await sleep(pause);
            // init runs after queueing so the timeout only covers the request itself
            const res = await this.fetchImpl(url, init());
            const remaining = res.headers.get("x-rate-limit-remaining");
            if (remaining !== null && Number(remaining) < LOW_RATE_LIMIT_REMAINING) {
                this.pauseUntil = Date.now() + LOW_RATE_LIMIT_PAUSE_MS;
            }
            return res;
        } finally {
            this.releaseRequestSlot();
        }
    }

    private async acquireRequestSlot(): Promise<void> {
        if (this.activeRequests < MAX_CONCURRENT_REQUESTS) {
            this.activeRequests += 1;
            return;
        }
        await new Promise<void>((resolve) => this.waitingRequests.push(resolve));
    }

    private releaseRequestSlot(): void {
        // the next waiter inherits the existing slot before a new request can acquire it
        const next = this.waitingRequests.shift();
        if (next) next();
        else this.activeRequests -= 1;
    }

    // the bearer token must only ever travel to the configured Canvas origin
    private canvasUrl(raw: string, label: string): URL {
        const next = canonicalCanvasUrl(raw, this.baseUrl);
        if (!next) throw new CanvasError(502, `Canvas ${label} is invalid.`);
        if (next.origin !== this.baseOrigin) {
            throw new CanvasError(502, `Canvas ${label} points outside the configured Canvas origin.`);
        }
        return next;
    }

    private async toCanvasError(res: Response, operation: string): Promise<CanvasError> {
        const body = await safeBody(res);
        const canvasMessage = canvasFailureDetail(body) ?? (res.statusText || `HTTP ${res.status}`);
        return new CanvasError(res.status, `Canvas ${operation} failed: ${canvasMessage}${tokenHint(res.status, canvasMessage)}`, { body });
    }

    private buildUrl(path: string, query?: Query): string {
        // encodeURIComponent keeps "." and "..", which new URL() would resolve away from the intended resource
        const segments = (path.split("?")[0] ?? "").split(/[/\\]/);
        if (segments.some((segment) => /^(\.|%2e){1,2}$/i.test(segment))) {
            throw new CanvasError(
                400,
                "Canvas request path contains a '.' or '..' segment, which is not a valid identifier.",
            );
        }
        const url = new URL(path.startsWith("/") ? path : `/${path}`, this.baseUrl);
        if (query) {
            for (const [k, v] of Object.entries(query)) {
                if (v === undefined || v === null) continue;
                if (Array.isArray(v)) {
                    for (const item of v) url.searchParams.append(`${k}[]`, String(item));
                } else {
                    url.searchParams.set(k, String(v));
                }
            }
        }
        return url.toString();
    }
}

function parseUploadedFile(body: unknown): UploadedFile {
    const parsed = uploadedFileSchema.safeParse(body);
    if (!parsed.success) throw new CanvasError(502, "Canvas upload confirmation did not include a file id.");
    const { id, display_name, filename, size, upload_status } = parsed.data;
    const contentType = parsed.data["content-type"];
    return {
        id,
        ...(display_name !== undefined ? { display_name } : {}),
        ...(filename !== undefined ? { filename } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(contentType !== undefined ? { "content-type": contentType } : {}),
        ...(upload_status !== undefined ? { upload_status } : {}),
    };
}

async function readJsonOrNull<T>(res: Response): Promise<T | null> {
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

function arrayPage<T>(body: unknown): T[] {
    if (!Array.isArray(body)) throw new CanvasError(502, "Canvas pagination response must be an array.");
    return body as T[];
}

function fieldPage<T>(body: unknown, field: string): T[] {
    const wrapped = Array.isArray(body) || body === null || typeof body !== "object"
        ? body
        : Object.getOwnPropertyDescriptor(body, field)?.value;
    if (!Array.isArray(wrapped)) {
        throw new CanvasError(502, `Canvas pagination response must be an array or include ${field}.`);
    }
    return wrapped as T[];
}

async function safeBody(res: Response): Promise<unknown> {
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
