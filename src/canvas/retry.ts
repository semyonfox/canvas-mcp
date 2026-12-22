const MAX_RETRY_DELAY_MS = 5_000;

export function isServerError(status: number): boolean {
    return status >= 500 && status < 600;
}

// Canvas signals throttling with 403 "Rate Limit Exceeded" rather than 429
export async function isThrottled(res: Response): Promise<boolean> {
    if (res.status === 429) return true;
    if (res.status !== 403) return false;
    const body = await res.clone().text().catch(() => "");
    return body.toLowerCase().includes("rate limit exceeded");
}

export function retryDelayMs(res: Response, attempt: number, baseDelayMs: number): number {
    const retryAfter = retryAfterMs(res.headers.get("retry-after"));
    if (retryAfter !== undefined) return retryAfter;
    return backoffMs(attempt, baseDelayMs);
}

export function backoffMs(attempt: number, baseDelayMs: number): number {
    return Math.min(baseDelayMs * 2 ** attempt, MAX_RETRY_DELAY_MS);
}

function retryAfterMs(value: string | null): number | undefined {
    if (!value) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(seconds * 1_000, MAX_RETRY_DELAY_MS);
    }
    const timestamp = Date.parse(value);
    if (Number.isNaN(timestamp)) return undefined;
    return Math.min(Math.max(timestamp - Date.now(), 0), MAX_RETRY_DELAY_MS);
}

export function isRetryableNetworkError(error: unknown): boolean {
    if (!(error instanceof Error) || error.name === "AbortError" || error.name === "TimeoutError") return false;
    const cause = error.cause;
    if (!cause || typeof cause !== "object" || !("code" in cause)) return false;
    const code = cause.code;
    return code === "ECONNRESET"
        || code === "ECONNREFUSED"
        || code === "ETIMEDOUT"
        || code === "EAI_AGAIN"
        || code === "UND_ERR_SOCKET"
        || code === "UND_ERR_CONNECT_TIMEOUT";
}

export function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}
