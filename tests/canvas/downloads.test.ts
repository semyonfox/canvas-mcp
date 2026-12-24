import { describe, expect, it, vi } from "vitest";
import { CanvasClient, type FetchLike } from "../../src/canvas/client.js";

const signed = "https://canvas.example/files/7?verifier=private";
const storage = "https://storage.example/file?signature=private";

function client(fetch: FetchLike) {
    return new CanvasClient({ domain: "canvas.example", token: "canvas-token", fetch });
}

describe("CanvasClient.downloadFile", () => {
    it("never sends the Canvas token, including on relative and cross-origin redirects", async () => {
        const fetch = vi.fn<FetchLike>()
            .mockResolvedValueOnce(Response.redirect(storage))
            .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "/final" } }))
            .mockResolvedValueOnce(new Response("brief"));
        const bytes = await client(fetch).downloadFile(signed, 5);
        expect(new TextDecoder().decode(bytes)).toBe("brief");
        expect(fetch.mock.calls.map(([url]) => url)).toEqual([signed, storage, "https://storage.example/final"]);
        for (const [, init] of fetch.mock.calls) {
            expect(new Headers(init?.headers).has("authorization")).toBe(false);
            expect(init?.redirect).toBe("manual");
            expect(init?.signal).toBeInstanceOf(AbortSignal);
        }
    });

    it("rejects HTTP before the first request and at a later hop", async () => {
        const fetch = vi.fn<FetchLike>().mockResolvedValueOnce(Response.redirect("http://storage.example"));
        const canvas = client(fetch);
        await expect(canvas.downloadFile("http://canvas.example", 1)).rejects.toThrow("HTTPS");
        expect(fetch).not.toHaveBeenCalled();
        await expect(canvas.downloadFile(signed, 1)).rejects.toThrow("HTTPS");
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("cancels the stream as soon as the real bytes exceed 25 MB", async () => {
        const chunk = new Uint8Array(1024 * 1024);
        const cancel = vi.fn();
        let sent = 0;
        const body = new ReadableStream({
            pull(controller) {
                if (++sent > 27) controller.close();
                else controller.enqueue(chunk);
            },
            cancel,
        }, { highWaterMark: 0 });
        const canvas = client(async () => new Response(body, { headers: { "content-length": "1" } }));
        await expect(canvas.downloadFile(signed, 1)).rejects.toThrow("25 MB");
        expect(sent).toBe(26);
        expect(cancel).toHaveBeenCalledOnce();
    });

    it("keeps signed URLs out of HTTP and network errors", async () => {
        const fetch = vi.fn<FetchLike>()
            .mockResolvedValueOnce(new Response(storage, { status: 403, statusText: signed }))
            .mockRejectedValueOnce(new Error(storage));
        const canvas = client(fetch);
        await expect(canvas.downloadFile(signed, 1)).rejects.toThrow(/^File download failed with HTTP 403\.$/);
        await expect(canvas.downloadFile(signed, 1)).rejects.toThrow(/^Could not download the file from storage\.$/);
    });
});
