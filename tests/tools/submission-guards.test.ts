import { describe, expect, it, vi } from "vitest";
import { CanvasClient } from "../../src/canvas/client.js";
import { submissionTools } from "../../src/tools/submissions.js";

const DOMAIN = "x.instructure.com";
const API = `https://${DOMAIN}/api/v1`;
const ASSIGNMENT = `${API}/courses/5/assignments/10`;
const SELF = `${ASSIGNMENT}/submissions/self`;
const SUBMIT = `${ASSIGNMENT}/submissions`;

const submitTool = submissionTools.find((tool) => tool.name === "canvas_submit_assignment");
if (!submitTool) throw new Error("canvas_submit_assignment is not registered");

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    });
}

function clientFor(routes: Record<string, Response>) {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        const url = String(input);
        calls.push({ method, url, ...(typeof init?.body === "string" ? { body: init.body } : {}) });
        const response = routes[`${method} ${url}`];
        if (!response) throw new Error(`unexpected ${method} ${url}`);
        return response;
    });
    return {
        calls,
        canvas: new CanvasClient({ domain: DOMAIN, token: "secret-token", fetch }),
    };
}

async function submit(canvas: CanvasClient, args: Record<string, unknown>, uploadRoots: readonly string[] = []) {
    return submitTool!.handler(submitTool!.inputSchema.parse(args), { canvas, uploadRoots });
}

const fileIdArgs = {
    course_id: "5",
    assignment_id: "10",
    submission_type: "online_upload",
    file_ids: ["900"],
};

function openAssignment(submission: Record<string, unknown>) {
    return clientFor({
        [`GET ${ASSIGNMENT}`]: json({
            id: "10",
            submission_types: ["online_upload"],
            allowed_attempts: 1,
        }),
        [`GET ${SELF}`]: json({ id: "77", workflow_state: "submitted", attempt: 1, ...submission }),
        [`POST ${SUBMIT}`]: json({
            id: "77",
            workflow_state: "submitted",
            attempt: 2,
            attachments: [{ id: "900", filename: "notes.pdf", size: 4 }],
        }, 201),
    });
}

describe("submission write guards", () => {
    it("submits when an extra attempt remains and records the attempt already used", async () => {
        const { canvas, calls } = openAssignment({ extra_attempts: 1 });

        const result = await submit(canvas, fileIdArgs);

        expect(result.isError).toBeUndefined();
        expect(result.structuredContent).toMatchObject({
            id: "77",
            workflow_state: "submitted",
            attempt: 2,
            previous_attempt: 1,
            attachments: [{ id: "900", filename: "notes.pdf", size: 4 }],
        });
        expect(calls.filter((call) => call.method !== "GET")).toEqual([{
            method: "POST",
            url: SUBMIT,
            body: JSON.stringify({ submission: { submission_type: "online_upload", file_ids: ["900"] } }),
        }]);
    });

    it("lets a redo request through after the allowed attempts are used", async () => {
        const { canvas, calls } = openAssignment({ redo_request: true });

        const result = await submit(canvas, fileIdArgs);

        expect(result.isError).toBeUndefined();
        expect(result.structuredContent).toMatchObject({ previous_attempt: 1, workflow_state: "submitted" });
        expect(calls.some((call) => call.method === "POST" && call.url === SUBMIT)).toBe(true);
    });

    it("refuses an empty upload before calling Canvas", async () => {
        const fetch = vi.fn(async () => {
            throw new Error("Canvas was contacted");
        });
        const canvas = new CanvasClient({ domain: DOMAIN, token: "secret-token", fetch });

        await expect(submit(canvas, {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            content_base64: "",
            filename: "empty.pdf",
        })).rejects.toThrow("Refusing to upload an empty file.");
        expect(fetch).not.toHaveBeenCalled();
    });

    it("refuses a relative file path before calling Canvas", async () => {
        const fetch = vi.fn(async () => {
            throw new Error("Canvas was contacted");
        });
        const canvas = new CanvasClient({ domain: DOMAIN, token: "secret-token", fetch });

        await expect(submit(canvas, {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_path: "report.pdf",
        }, ["/tmp/canvas-uploads"])).rejects.toThrow("file_path must be absolute.");
        expect(fetch).not.toHaveBeenCalled();
    });
});
