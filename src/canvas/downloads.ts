import type { FetchLike } from "./client.js";
import { CanvasError } from "./errors.js";

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function tooLarge() {
    return new CanvasError(413, "The file exceeds the 25 MB download limit.");
}

async function readFileBody(response: Response): Promise<Uint8Array> {
    if (!response.body) throw new CanvasError(502, "The file download was empty.");
    if (Number(response.headers.get("content-length")) > MAX_BYTES) {
        await response.body.cancel();
        throw tooLarge();
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks, size);
        size += value.byteLength;
        if (size > MAX_BYTES) {
            await reader.cancel();
            throw tooLarge();
        }
        chunks.push(value);
    }
}

export async function downloadFile(fetch: FetchLike, url: string, size: number, timeoutMs: number): Promise<Uint8Array> {
    if (size > MAX_BYTES) throw tooLarge();
    const signal = AbortSignal.timeout(timeoutMs);
    try {
        let target = new URL(url);
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (target.protocol !== "https:" || target.username || target.password) {
                throw new CanvasError(502, "File downloads require HTTPS without embedded credentials.");
            }
            // the signed URL is sufficient, even when the first hop is on Canvas
            const res = await fetch(target.href, { method: "GET", redirect: "manual", signal });
            if (res.ok) return await readFileBody(res);
            await res.body?.cancel();
            const location = res.headers.get("location");
            if (![301, 302, 303, 307, 308].includes(res.status) || !location) {
                throw new CanvasError(res.status, `File download failed with HTTP ${res.status}.`);
            }
            target = new URL(location, target);
        }
        throw new CanvasError(502, "Too many file download redirects.");
    } catch (error) {
        if (error instanceof CanvasError) throw error;
        // URL, fetch and stream errors can include the signed link
        if (signal.aborted) throw new CanvasError(504, "The file download timed out.");
        throw new CanvasError(502, "Could not download the file from storage.");
    }
}
