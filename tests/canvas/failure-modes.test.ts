import { describe, expect, it, vi } from "vitest";
import { CanvasClient } from "../../src/canvas/client.js";
import { CanvasError } from "../../src/canvas/errors.js";
import { isListedTool, isReadOnlyTool } from "../../src/server.js";
import { allTools } from "../../src/tools/index.js";
import { quizTools } from "../../src/tools/quizzes.js";
import { moduleTools } from "../../src/tools/modules.js";
import { submissionTools } from "../../src/tools/submissions.js";
import { matchAttachments } from "../../src/tools/submission-files.js";
import { createModernClient } from "../fixtures/mcp-client.js";

const DOMAIN = "x.instructure.com";

function client(fetch: typeof globalThis.fetch): CanvasClient {
    return new CanvasClient({ domain: DOMAIN, token: "1234~abcdefghijKLMNOP", fetch });
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", ...headers },
    });
}

describe("Canvas error text", () => {
    it("reports the nested Canvas message when a status string comes first", async () => {
        const fetch = vi.fn().mockResolvedValue(json({
            status: "unauthorized",
            errors: [{ message: "user not authorized to perform that action" }],
        }, 403));
        const error = await client(fetch).get("/api/v1/files/1").catch((cause: unknown) => cause);

        expect(error).toBeInstanceOf(CanvasError);
        expect((error as Error).message).toContain("user not authorized to perform that action");
        expect((error as Error).message).not.toContain("unauthorized");
    });

    it("reports validation messages Canvas sends as plain strings", async () => {
        const cases: Array<[unknown, string]> = [
            [{ errors: ["assignment is locked"] }, "assignment is locked"],
            [{ errors: { name: ["cannot be blank"] } }, "name: cannot be blank"],
            [{ errors: { name: "is too long" } }, "name: is too long"],
        ];
        for (const [body, expected] of cases) {
            const fetch = vi.fn().mockResolvedValue(json(body, 400));
            const error = await client(fetch).get("/api/v1/courses/1").catch((cause: unknown) => cause);
            expect((error as Error).message).toContain(expected);
        }
    });

    it("names the fields in a Canvas validation error, up to three of them", async () => {
        const fetch = vi.fn().mockResolvedValue(json({
            errors: {
                name: [{ attribute: "name", type: "blank", message: "blank" }],
                points_possible: [{ attribute: "points_possible", type: "invalid", message: "invalid" }],
                due_at: [{ attribute: "due_at", type: "invalid", message: "invalid" }],
                lock_at: [{ attribute: "lock_at", type: "invalid", message: "invalid" }],
            },
        }, 400));
        const error = await client(fetch).post("/api/v1/courses/1/assignments", {}).catch((cause: unknown) => cause);

        expect((error as Error).message).toBe(
            "Canvas POST /api/v1/courses/1/assignments failed: name: blank; points_possible: invalid; due_at: invalid",
        );
    });

    it("redacts a Canvas token echoed in an error message", async () => {
        const fetch = vi.fn().mockResolvedValue(json({
            errors: [{ message: "rejected token 1234~abcdefghijKLMNOP" }],
        }, 401));
        const error = await client(fetch).get("/api/v1/users/self").catch((cause: unknown) => cause);

        expect((error as Error).message).toContain("[redacted]");
        expect((error as Error).message).not.toContain("abcdefghijKLMNOP");
    });

    it("does not pass an HTML error page or its markup through to the caller", async () => {
        const fetch = vi.fn().mockResolvedValue(new Response(
            "<!DOCTYPE html><html><body>session=1234~abcdefghijKLMNOP</body></html>",
            { status: 502, headers: { "content-type": "text/html" } },
        ));
        const error = await client(fetch).get("/api/v1/courses").catch((cause: unknown) => cause);

        expect(error).toMatchObject({ status: 502 });
        expect((error as Error).message).not.toContain("<!DOCTYPE");
        expect((error as Error).message).not.toContain("abcdefghijKLMNOP");
    });

    it("turns invalid JSON into a CanvasError that does not quote the body", async () => {
        const fetch = vi.fn().mockResolvedValue(new Response(
            "<!DOCTYPE html>not json 1234~abcdefghijKLMNOP",
            { status: 200 },
        ));
        const error = await client(fetch).get("/api/v1/courses/1").catch((cause: unknown) => cause);

        expect(error).toBeInstanceOf(CanvasError);
        expect((error as Error).message).toMatch(/not valid JSON|HTML error page/);
        expect((error as Error).message).not.toContain("abcdefghijKLMNOP");
    });
});

describe("pagination edges", () => {
    it("follows a next link whose rel is not lowercase and not the first parameter", async () => {
        const fetch = vi.fn()
            .mockResolvedValueOnce(json([1], 200, {
                link: '<https://x.instructure.com/api/v1/things?page=2>; title="more"; rel="Next"',
            }))
            .mockResolvedValueOnce(json([2]));
        const all = await client(fetch).collectPaginated<number>("/api/v1/things");
        expect(all).toEqual([1, 2]);
    });

    it("resolves a relative next link against the configured Canvas origin", async () => {
        const fetch = vi.fn()
            .mockResolvedValueOnce(json(["a"], 200, { link: '</api/v1/things?page=2>; rel="next"' }))
            .mockResolvedValueOnce(json(["b"]));
        const all = await client(fetch).collectPaginated<string>("/api/v1/things");
        expect(all).toEqual(["a", "b"]);
        expect(String(fetch.mock.calls[1]?.[0])).toBe("https://x.instructure.com/api/v1/things?page=2");
    });

    it("drops access_token from a pagination link before requesting it", async () => {
        const fetch = vi.fn()
            .mockResolvedValueOnce(json(["a"], 200, {
                link: '<https://x.instructure.com/api/v1/things?page=2&access_token=1234~abcdefghijKLMNOP>; rel="next"',
            }))
            .mockResolvedValueOnce(json(["b"]));
        await client(fetch).collectPaginated<string>("/api/v1/things");
        const nextUrl = String(fetch.mock.calls[1]?.[0]);
        expect(nextUrl).not.toContain("access_token");
        expect(nextUrl).not.toContain("abcdefghijKLMNOP");
        expect(nextUrl).toContain("page=2");
    });

    it("still retries a server error after throttles have used their own budget", async () => {
        const throttled = () => new Response("403 Forbidden (Rate Limit Exceeded)", {
            status: 403,
            headers: { "retry-after": "0" },
        });
        const fetch = vi.fn()
            .mockResolvedValueOnce(throttled())
            .mockResolvedValueOnce(throttled())
            .mockResolvedValueOnce(json({ error: "down" }, 502, { "retry-after": "0" }))
            .mockResolvedValueOnce(json({ ok: true }));
        await expect(client(fetch).get("/api/v1/x")).resolves.toEqual({ ok: true });
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it("retries a dropped GET connection", async () => {
        const reset = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
        const fetch = vi.fn()
            .mockRejectedValueOnce(reset)
            .mockResolvedValueOnce(json({ ok: true }));
        await expect(client(fetch).get("/api/v1/x")).resolves.toEqual({ ok: true });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("does not retry a dropped connection on a write", async () => {
        const reset = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
        const fetch = vi.fn().mockRejectedValueOnce(reset);
        await expect(client(fetch).post("/api/v1/x", { value: true }))
            .rejects.toThrow(/may or may not have been applied\. Check Canvas before retrying/);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("says Canvas answered when a successful write body cannot be read", async () => {
        const body = new ReadableStream({
            pull(controller) {
                controller.error(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
            },
        });
        const fetch = vi.fn().mockResolvedValue(new Response(body, { status: 201 }));
        await expect(client(fetch).post("/api/v1/x", { value: true })).rejects.toMatchObject({
            status: 502,
            message: "Canvas answered with HTTP 201 but the response body could not be read. This change was probably applied. Check Canvas before retrying.",
        });
    });
});

describe("wrapped quiz submission pages", () => {
    it("follows Link headers on the quiz_submissions wrapper", async () => {
        const path = "/api/v1/courses/10/quizzes/5/submissions";
        const fetch = vi.fn()
            .mockResolvedValueOnce(json({ quiz_submissions: [{ id: "1", score: 10 }] }, 200, {
                link: `<https://${DOMAIN}${path}?page=2&per_page=100>; rel="next"`,
            }))
            .mockResolvedValueOnce(json({ quiz_submissions: [{ id: "2", score: 20 }] }));
        const tool = quizTools.find((entry) => entry.name === "canvas_list_my_quiz_submissions");
        if (!tool) throw new Error("missing tool");
        const result = await tool.handler(
            { course_id: "10", quiz_id: "5" },
            { canvas: client(fetch) },
        );
        expect(result.structuredContent).toEqual([
            { id: "1", score: 10 },
            { id: "2", score: 20 },
        ]);
        expect(String(fetch.mock.calls[0]?.[0])).toContain("per_page=100");
    });
});

describe("module items omitted from the list", () => {
    it("loads module items when Canvas leaves them out of an include=items response", async () => {
        const collect = vi.fn(async (path: string) => {
            if (path.endsWith("/modules")) {
                return [{ id: "3", name: "Week 1", items_count: 2, items_url: "https://x/items" }];
            }
            if (path.endsWith("/items")) return [{ id: "9", title: "Lecture" }, { id: "10", title: "Lab" }];
            throw new Error(`unexpected ${path}`);
        });
        const tool = moduleTools.find((entry) => entry.name === "canvas_list_modules");
        if (!tool) throw new Error("missing tool");
        const result = await tool.handler(
            { course_id: "10", include: ["items", "content_details"] },
            { canvas: { collectPaginated: collect } as unknown as CanvasClient },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/10/modules/3/items",
            { per_page: 100, include: ["content_details"] },
        );
        expect(result.structuredContent).toEqual([
            expect.objectContaining({
                id: "3",
                items: [{ id: "9", title: "Lecture" }, { id: "10", title: "Lab" }],
            }),
        ]);
    });

    it("does not swallow a failure while loading omitted module items", async () => {
        const collect = vi.fn(async (path: string) => {
            if (path.endsWith("/modules")) return [{ id: "3", name: "Week 1", items_count: 2 }];
            throw new CanvasError(503, "Canvas GET failed: unavailable");
        });
        const tool = moduleTools.find((entry) => entry.name === "canvas_list_modules");
        if (!tool) throw new Error("missing tool");
        await expect(tool.handler(
            { course_id: "10", include: ["items"] },
            { canvas: { collectPaginated: collect } as unknown as CanvasClient },
        )).rejects.toMatchObject({ status: 503 });
    });
});

describe("submission file checks", () => {
    it("does not report a file missing when looking it up fails with a server error", async () => {
        const canvas = {
            get: vi.fn().mockRejectedValue(new CanvasError(503, "Canvas GET /api/v1/files/9 failed: unavailable")),
        } as unknown as CanvasClient;
        await expect(matchAttachments(canvas, ["9"], [])).rejects.toMatchObject({ status: 503 });
    });

    it("reports a file missing when Canvas will not show its metadata", async () => {
        const canvas = {
            get: vi.fn().mockRejectedValue(new CanvasError(403, "Canvas GET failed: user not authorized")),
        } as unknown as CanvasClient;
        await expect(matchAttachments(canvas, ["9"], [])).resolves.toEqual({ missing: ["9"], copied: {} });
    });

    it("says the submission was accepted when the read-back fails", async () => {
        let selfReads = 0;
        const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
            const method = init?.method ?? "GET";
            const url = String(input);
            if (method === "GET" && url.endsWith("/assignments/10")) {
                return json({ id: "10", submission_types: ["online_upload"], allowed_attempts: -1 });
            }
            if (method === "GET" && url.endsWith("/submissions/self")) {
                selfReads += 1;
                if (selfReads === 1) return json({ id: "77", attempt: 0, attachments: [] });
                return json({ errors: [{ message: "temporarily unavailable" }] }, 503);
            }
            if (method === "POST" && url.endsWith("/submissions")) {
                return json({ id: "77", workflow_state: "submitted", attempt: 1 }, 201);
            }
            throw new Error(`unexpected ${method} ${url}`);
        });
        const tool = submissionTools.find((entry) => entry.name === "canvas_submit_assignment");
        if (!tool) throw new Error("missing tool");
        const result = await tool.handler(tool.inputSchema.parse({
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_ids: ["900"],
        }), { canvas: client(fetch) });

        expect(result.isError).toBe(true);
        const body = result.structuredContent as { error: string; submission: { attempt?: number } };
        expect(body.error).toMatch(/accepted the submission/i);
        expect(body.error).toMatch(/do not submit again/i);
        expect(body.error).toContain("temporarily unavailable");
        expect(body.submission.attempt).toBe(1);
        expect(fetch.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(1);
    });

    it("says the submission was accepted when checking a copied attachment fails", async () => {
        const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
            const method = init?.method ?? "GET";
            const url = String(input);
            if (method === "GET" && url.endsWith("/assignments/10")) {
                return json({ id: "10", submission_types: ["online_upload"], allowed_attempts: -1 });
            }
            if (method === "GET" && url.endsWith("/submissions/self")) {
                return json({ id: "77", attempt: 0, attachments: [] });
            }
            if (method === "POST" && url.endsWith("/submissions")) {
                return json({
                    id: "77",
                    workflow_state: "submitted",
                    attempt: 1,
                    attachments: [{ id: "901", filename: "essay.pdf", size: 10 }],
                }, 201);
            }
            if (method === "GET" && url.endsWith("/files/900")) {
                return json({ errors: [{ message: "temporarily unavailable" }] }, 503);
            }
            throw new Error(`unexpected ${method} ${url}`);
        });
        const tool = submissionTools.find((entry) => entry.name === "canvas_submit_assignment");
        if (!tool) throw new Error("missing tool");
        const result = await tool.handler(tool.inputSchema.parse({
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_ids: ["900"],
        }), { canvas: client(fetch) });

        expect(result.isError).toBe(true);
        const body = result.structuredContent as { error: string; submission: { attempt?: number } };
        expect(body.error).toMatch(/accepted the submission/i);
        expect(body.error).toMatch(/do not submit again/i);
        expect(body.submission.attempt).toBe(1);
        expect(fetch.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(1);
    });
});

describe("writes that may have landed", () => {
    it("names the tool to check with, sends the write once and names none when no tool can tell", async () => {
        const canvasFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) =>
            (init?.method ?? "GET") === "GET" ? Response.json({}) : new Response("down", { status: 503 }));
        const { client, handler } = await createModernClient(canvasFetch, { writes: "teaching" });
        const failure = async (name: string, args: Record<string, unknown>) =>
            JSON.stringify((await client.callTool({ name, arguments: args })).content);

        expect(await failure("canvas_send_conversation", { recipients: ["7"], body: "Hi" }))
            .toContain("may or may not have been applied. Call canvas_list_conversations with scope=sent to check before retrying.");
        expect(canvasFetch).toHaveBeenCalledTimes(1);
        expect(await failure("canvas_create_user", { account_id: "1", name: "Ada", login_id: "ada" }))
            .toContain("may or may not have been applied. Check Canvas before retrying.");
        expect(await failure("canvas_bulk_delete_announcements", { course_id: "1", announcement_ids: ["2"] }))
            .toContain("Call canvas_list_discussion_topics with only_announcements=true to check");
        await client.close();
        await handler.close();
    });

    it("only names registered tools that are listed wherever the write is", () => {
        const wrong = allTools.filter(({ checkWith, staff }) => {
            if (checkWith === undefined) return false;
            const check = allTools.find((tool) => tool.name === checkWith.split(" ")[0]);
            return !check || !isReadOnlyTool(check) || !isListedTool(check, staff ? "teacher" : "student");
        });
        expect(wrong.map((tool) => tool.name)).toEqual([]);
    });
});
