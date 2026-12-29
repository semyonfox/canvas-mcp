import { describe, it, expect, vi, beforeEach } from "vitest";
import { CanvasClient } from "../../src/canvas/client.js";
import { CanvasError } from "../../src/canvas/errors.js";

function mockFetch(responses: Array<{ status: number; body: unknown; headers?: Record<string, string> }>) {
    const fn = vi.fn();
    for (const r of responses) {
        fn.mockResolvedValueOnce(
            new Response(JSON.stringify(r.body), {
                status: r.status,
                headers: { "content-type": "application/json", ...(r.headers ?? {}) },
            }),
        );
    }
    return fn;
}

describe("CanvasClient.get", () => {
    beforeEach(() => vi.restoreAllMocks());

    it("sends bearer auth and returns parsed JSON", async () => {
        const fetch = mockFetch([{ status: 200, body: { id: 1, name: "c1" } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        const result = await client.get<{ id: number; name: string }>("/api/v1/courses/1");
        expect(result).toEqual({ id: 1, name: "c1" });
        const [url, init] = fetch.mock.calls[0];
        expect(url).toBe("https://x.instructure.com/api/v1/courses/1");
        expect((init.headers as Headers).get("authorization")).toBe("Bearer tok");
        expect((init.headers as Headers).get("accept")).toBe("application/json+canvas-string-ids");
    });

    it("serializes query params and repeats array fields the way Canvas expects", async () => {
        const fetch = mockFetch([{ status: 200, body: [] }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        await client.get("/api/v1/courses", {
            enrollment_state: "active",
            per_page: 50,
            include: ["term", "teachers"],
            search_term: undefined,
        });
        const url = new URL(fetch.mock.calls[0]?.[0] as string);
        expect(`${url.origin}${url.pathname}`).toBe("https://x.instructure.com/api/v1/courses");
        expect(url.searchParams.get("enrollment_state")).toBe("active");
        expect(url.searchParams.get("per_page")).toBe("50");
        expect(url.searchParams.getAll("include[]")).toEqual(["term", "teachers"]);
        expect(url.searchParams.has("search_term")).toBe(false);
    });

    it("preserves integer tokens before JSON number rounding, including nested and root values", async () => {
        const fetch = vi.fn().mockImplementation(async () => new Response(
            '{"id":9223372036854775807,"nested":{"ids":[9007199254740993,"9223372036854775806"]},"text":"id: 9223372036854775807","score":42.5,"count":9007199254740991}',
        ));
        const client = new CanvasClient({ domain: "canvas.example.test", token: "test-token", fetch });
        expect(await client.get("/api/v1/courses/1")).toEqual({
            id: "9223372036854775807",
            nested: { ids: ["9007199254740993", "9223372036854775806"] },
            text: "id: 9223372036854775807",
            score: 42.5,
            count: 9007199254740991,
        });
        fetch.mockImplementation(async () => new Response("9223372036854775807"));
        expect(await client.get("/api/v1/courses/1")).toBe("9223372036854775807");
    });

    it("throws CanvasError on 4xx without retry", async () => {
        const fetch = mockFetch([{ status: 404, body: { errors: [{ message: "not found" }] } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        await expect(client.get("/api/v1/courses/999")).rejects.toBeInstanceOf(CanvasError);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("retries retryable 5xx GET responses", async () => {
        const fetch = mockFetch([
            { status: 502, body: {}, headers: { "retry-after": "0" } },
            { status: 200, body: { ok: true } },
        ]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        const result = await client.get<{ ok: boolean }>("/api/v1/x");
        expect(result).toEqual({ ok: true });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("stops retrying a GET after two 5xx responses", async () => {
        const fetch = mockFetch([
            { status: 503, body: { error: "down" }, headers: { "retry-after": "0" } },
            { status: 503, body: { error: "down" }, headers: { "retry-after": "0" } },
            { status: 503, body: { error: "still down" }, headers: { "retry-after": "0" } },
            { status: 200, body: { ok: true } },
        ]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.get("/api/v1/x")).rejects.toMatchObject({
            status: 503,
            message: expect.stringContaining("still down"),
        });
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it("retries 429 GET responses", async () => {
        const fetch = mockFetch([
            { status: 429, body: { error: "slow down" }, headers: { "retry-after": "0" } },
            { status: 200, body: { ok: true } },
        ]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.get<{ ok: boolean }>("/api/v1/x")).resolves.toEqual({ ok: true });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("does not retry on 401", async () => {
        const fetch = mockFetch([{ status: 401, body: { errors: [{ message: "bad token" }] } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        await expect(client.get("/api/v1/self")).rejects.toMatchObject({ status: 401 });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("refuses a path with a dot segment instead of requesting the parent resource", async () => {
        const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        for (const id of ["..", ".", "%2E%2e", ".%2e"]) {
            await expect(client.get(`/api/v1/courses/1/pages/${id}`, { include: ["body"] })).rejects.toMatchObject({
                status: 400,
                message: expect.stringContaining("'.' or '..' segment"),
            });
        }
        await client.get("/api/v1/courses/1/pages/..x");
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0]?.[0]).toBe("https://x.instructure.com/api/v1/courses/1/pages/..x");
    });

    it("returns null for 204 and empty successful responses", async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(new Response(null, { status: 204 }))
            .mockResolvedValueOnce(new Response(null, { status: 200 }));
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.delete<{ deleted: boolean }>("/api/v1/files/1")).resolves.toBeNull();
        await expect(client.post<{ ok: boolean }>("/api/v1/x", { value: true })).resolves.toBeNull();
    });
});

describe("CanvasClient.post", () => {
    beforeEach(() => vi.restoreAllMocks());

    it("sends POST with JSON body and returns parsed response", async () => {
        const fetch = mockFetch([{ status: 200, body: { marked: true } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        const result = await client.post<{ marked: boolean }>("/api/v1/courses/1/modules/2/items/3/mark_read");
        expect(result).toEqual({ marked: true });
        const [url, init] = fetch.mock.calls[0];
        expect(url).toBe("https://x.instructure.com/api/v1/courses/1/modules/2/items/3/mark_read");
        expect(init.method).toBe("POST");
        expect((init.headers as Headers).get("authorization")).toBe("Bearer tok");
    });

    it("retries Canvas's 403 rate-limit response, including for writes", async () => {
        const throttled = () => new Response("403 Forbidden (Rate Limit Exceeded)", {
            status: 403,
            headers: { "retry-after": "0", "x-rate-limit-remaining": "500" },
        });
        const fetch = vi.fn()
            .mockResolvedValueOnce(throttled())
            .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1 }), { status: 200 }));
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.post("/api/v1/x", { value: true })).resolves.toEqual({ id: 1 });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("reports throttling that outlasts the retries as a rate limit, not a denial", async () => {
        const fetch = vi.fn(async () => new Response("403 Forbidden (Rate Limit Exceeded)", {
            status: 403,
            headers: { "retry-after": "0" },
        }));
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.post("/api/v1/x", { value: true })).rejects.toMatchObject({
            status: 429,
            canvasCode: "rate_limited",
            message: expect.stringContaining("rate limit still exceeded"),
        });
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it("does not retry a 403 that is not throttling", async () => {
        const fetch = mockFetch([{ status: 403, body: { errors: [{ message: "user not authorized" }] } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.get("/api/v1/x")).rejects.toMatchObject({ status: 403 });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("keeps at most four Canvas requests in flight", async () => {
        let inFlight = 0;
        let peak = 0;
        let entered = 0;
        let markFull: () => void = () => {};
        const full = new Promise<void>((resolve) => {
            markFull = resolve;
        });
        let release: () => void = () => {};
        const released = new Promise<void>((resolve) => {
            release = resolve;
        });
        const fetch = vi.fn(() => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            entered += 1;
            if (entered === 4) markFull();
            return released.then(() => {
                inFlight -= 1;
                return new Response("{}", { status: 200 });
            });
        });
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        const pending = Promise.all(Array.from({ length: 10 }, (_, i) => client.get(`/api/v1/x/${i}`)));
        await full;
        expect(inFlight).toBe(4);
        expect(entered).toBe(4);
        release();
        await pending;
        expect(fetch).toHaveBeenCalledTimes(10);
        expect(peak).toBe(4);
        expect(inFlight).toBe(0);
    });

    it("pauses before the next request when the rate-limit budget runs low", async () => {
        vi.useFakeTimers();
        try {
            const fetch = vi.fn(async () => new Response("{}", {
                status: 200,
                headers: { "x-rate-limit-remaining": "42.5" },
            }));
            const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

            await client.get("/api/v1/a");
            expect(fetch).toHaveBeenCalledTimes(1);
            let finished = false;
            const second = client.get("/api/v1/b").then(() => {
                finished = true;
            });
            await vi.advanceTimersByTimeAsync(999);
            expect(finished).toBe(false);
            expect(fetch).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(1);
            await second;
            expect(fetch).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("does not retry failed mutations", async () => {
        const fetch = mockFetch([{ status: 503, body: { error: "maintenance" } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.post("/api/v1/x", { value: true })).rejects.toMatchObject({
            status: 503,
            message: expect.stringContaining("maintenance"),
        });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("preserves nested Canvas error messages and the response body", async () => {
        const body = { errors: { name: [{ message: "must not be blank" }] } };
        const fetch = mockFetch([{ status: 422, body }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        const error = await client.post("/api/v1/courses", { name: "" }).catch((cause: unknown) => cause);
        expect(error).toMatchObject({
            status: 422,
            body,
        });
        expect(error).toBeInstanceOf(CanvasError);
        expect((error as Error).message).toContain("must not be blank");
    });
});

describe("CanvasClient.patch", () => {
    it("does not retry a failed PATCH", async () => {
        const fetch = mockFetch([{ status: 503, body: { error: "maintenance" } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.patch("/api/quiz/v1/courses/1/quizzes/2/items/3", { title: "Updated" }))
            .rejects.toMatchObject({ status: 503, message: expect.stringContaining("maintenance") });
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "PATCH" });
    });
});

describe("CanvasClient.delete", () => {
    beforeEach(() => vi.restoreAllMocks());

    it("sends DELETE and returns parsed response", async () => {
        const fetch = mockFetch([{ status: 200, body: { id: 1, deleted: true } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        const result = await client.delete<{ id: number; deleted: boolean }>("/api/v1/courses/1");
        expect(result).toEqual({ id: 1, deleted: true });
        const [url, init] = fetch.mock.calls[0];
        expect(url).toBe("https://x.instructure.com/api/v1/courses/1");
        expect(init.method).toBe("DELETE");
    });
});

describe("CanvasClient pagination", () => {
    it("retries rate-limited pagination requests", async () => {
        const fetch = mockFetch([
            {
                status: 200,
                body: ["first"],
                headers: { link: '<https://x.instructure.com/api/v1/x?page=2>; rel="next"' },
            },
            { status: 429, body: { error: "slow down" }, headers: { "retry-after": "0" } },
            { status: 200, body: ["second"] },
        ]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.collectPaginated<string>("/api/v1/x")).resolves.toEqual(["first", "second"]);
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it("rejects pagination links that leave the configured Canvas origin", async () => {
        const fetch = mockFetch([
            {
                status: 200,
                body: ["first"],
                headers: { link: '<https://attacker.example/api/v1/x?page=2>; rel="next"' },
            },
        ]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });

        await expect(client.collectPaginated<string>("/api/v1/x")).rejects.toMatchObject({
            status: 502,
            message: expect.stringContaining("outside the configured Canvas origin"),
        });
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});

describe("CanvasClient.graphql", () => {
    it("posts the query and returns data", async () => {
        const fetch = mockFetch([{ status: 200, body: { data: { user: { name: "S" } } } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        await expect(client.graphql("query { user }", { id: "1" })).resolves.toEqual({ user: { name: "S" } });
        const [url, init] = fetch.mock.calls[0];
        expect(url).toBe("https://x.instructure.com/api/graphql");
        expect(JSON.parse(init.body as string)).toEqual({ query: "query { user }", variables: { id: "1" } });
    });

    it("retries a server error like a read", async () => {
        const fetch = mockFetch([
            { status: 502, body: { error: "bad gateway" }, headers: { "retry-after": "0" } },
            { status: 200, body: { data: { ok: 1 } } },
        ]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        await expect(client.graphql("{ ok }")).resolves.toEqual({ ok: 1 });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("turns a 200 with GraphQL errors into a CanvasError", async () => {
        const fetch = mockFetch([{ status: 200, body: { errors: [{ message: "Field 'nope' doesn't exist" }] } }]);
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        await expect(client.graphql("query { nope }")).rejects.toThrow("Canvas GraphQL query failed: Field 'nope' doesn't exist");
    });
});

describe("CanvasClient.uploadFile", () => {
    it("refuses a non-HTTPS upload URL before posting the file bytes", async () => {
        const fetch = vi.fn(async (url: string) => {
            if (String(url).startsWith("http://")) throw new Error(`sent bytes to ${url}`);
            return new Response(JSON.stringify({
                upload_url: "http://files.example/upload",
                upload_params: { signature: "sig" },
            }), { status: 200, headers: { "content-type": "application/json" } });
        });
        const client = new CanvasClient({ domain: "x.instructure.com", token: "tok", fetch });
        const bytes = Uint8Array.from([1, 2, 3, 4]);

        await expect(client.uploadFile("/api/v1/users/self/files", { name: "a.bin", bytes }))
            .rejects.toThrow("Canvas returned a non-HTTPS upload_url.");
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0]?.[0]).toBe("https://x.instructure.com/api/v1/users/self/files");
    });
});
