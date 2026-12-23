import { vi } from "vitest";
import { CanvasClient } from "../../src/canvas/client.js";
import type { ToolDef } from "../../src/tools/types.js";

const DOMAIN = "x.instructure.com";
export const API = `https://${DOMAIN}/api/v1`;
export const UPLOAD_URL = "https://inst-fs.example.net/files?token=signed-upload-token";
export const PDF = new TextEncoder().encode("%PDF-1.7 tiny test file");
export const PDF_BASE64 = Buffer.from(PDF).toString("base64");

interface Call {
    method: string;
    url: string;
    headers: Headers;
    body: RequestInit["body"];
}

type Route = (call: Call) => Response | undefined;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", ...headers },
    });
}

export function fakeNetwork(routes: Route[]) {
    const calls: Call[] = [];
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const call: Call = {
            method: init?.method ?? "GET",
            url: String(input),
            headers: new Headers(init?.headers),
            body: init?.body,
        };
        calls.push(call);
        for (const route of routes) {
            const res = route(call);
            if (res) return res;
        }
        throw new Error(`unexpected request ${call.method} ${call.url}`);
    });
    const canvas = new CanvasClient({ domain: DOMAIN, token: "secret-token", fetch });
    return { canvas, calls };
}

export const on = (method: string, url: string, reply: (call: Call) => Response): Route =>
    (call) => (call.method === method && call.url === url ? reply(call) : undefined);

export const assignmentOnly = (overrides: Record<string, unknown> = {}) =>
    on("GET", `${API}/courses/5/assignments/10`, () =>
        json(200, { id: "10", submission_types: ["online_upload"], allowed_extensions: ["pdf"], allowed_attempts: -1, ...overrides }));

export const currentSubmission = (overrides: Record<string, unknown> = {}) =>
    on("GET", `${API}/courses/5/assignments/10/submissions/self`, () =>
        json(200, { id: "77", workflow_state: "unsubmitted", attempt: null, ...overrides }));

export const assignment = (overrides: Record<string, unknown> = {}, submission: Record<string, unknown> = {}): Route => {
    const routes = [assignmentOnly(overrides), currentSubmission(submission)];
    return (call) => routes.reduce<Response | undefined>((found, route) => found ?? route(call), undefined);
};

export const callTo = (calls: Call[], method: string, url: string) =>
    calls.find((call) => call.method === method && call.url === url);
export const SLOT_PATH = `${API}/courses/5/assignments/10/submissions/self/files`;
export const SUBMIT_PATH = `${API}/courses/5/assignments/10/submissions`;

export const uploadSlot = on("POST", SLOT_PATH, () =>
    json(200, {
        upload_url: UPLOAD_URL,
        upload_params: { filename: "report.pdf", content_type: "application/pdf", signature: "sig-123" },
    }));

export const fileJson = (overrides: Record<string, unknown> = {}) => ({
    id: "900",
    display_name: "report.pdf",
    filename: "report.pdf",
    size: PDF.byteLength,
    "content-type": "application/pdf",
    url: `https://${DOMAIN}/files/900/download?verifier=do-not-leak`,
    ...overrides,
});

export const submitted = on("POST", `${API}/courses/5/assignments/10/submissions`, () =>
    json(201, {
        id: "77",
        assignment_id: "10",
        workflow_state: "submitted",
        submission_type: "online_upload",
        submitted_at: "2026-10-21T22:10:00Z",
        attempt: 1,
        late: false,
        missing: false,
        seconds_late: 0,
        preview_url: `https://${DOMAIN}/preview?verifier=do-not-leak`,
        attachments: [fileJson()],
    }));

function tool(tools: ToolDef[], name: string): ToolDef {
    const found = tools.find((t) => t.name === name);
    if (!found) throw new Error(`tool ${name} not registered`);
    return found;
}

export async function run(tools: ToolDef[], name: string, args: Record<string, unknown>, canvas: CanvasClient, uploadRoots: string[] = []) {
    const t = tool(tools, name);
    return t.handler(t.inputSchema.parse(args), { canvas, uploadRoots });
}

export const submitArgs = {
    course_id: "5",
    assignment_id: "10",
    submission_type: "online_upload",
    content_base64: PDF_BASE64,
    filename: "report.pdf",
};
