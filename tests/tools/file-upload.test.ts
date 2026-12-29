import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileTools } from "../../src/tools/files.js";
import { submissionTools } from "../../src/tools/submissions.js";
import {
    API,
    assignment,
    callTo,
    fakeNetwork,
    fileJson,
    json,
    on,
    PDF,
    PDF_BASE64,
    run,
    SLOT_PATH,
    submitted,
    UPLOAD_URL,
    uploadSlot,
} from "../fixtures/uploads.js";

describe("file_path uploads", () => {
    let root: string;
    let outside: string;

    beforeAll(async () => {
        root = await mkdtemp(join(tmpdir(), "canvas-upload-root-"));
        outside = await mkdtemp(join(tmpdir(), "canvas-upload-outside-"));
        await writeFile(join(root, "report.pdf"), PDF);
        await mkdir(join(root, ".secret"));
        await writeFile(join(root, ".secret", "key.pdf"), PDF);
        await writeFile(join(outside, "other.pdf"), PDF);
        await symlink(join(outside, "other.pdf"), join(root, "escape.pdf"));
    });

    afterAll(async () => {
        await rm(root, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
    });

    const pathArgs = (file_path: string) => ({
        course_id: "5",
        assignment_id: "10",
        submission_type: "online_upload",
        file_path,
    });

    it("uploads a file inside an allowed root under its basename", async () => {
        const { canvas, calls } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => json(201, fileJson())),
            submitted,
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", pathArgs(join(root, "report.pdf")), canvas, [root]);

        expect(result.isError).toBeUndefined();
        expect(JSON.parse(String(callTo(calls, "POST", SLOT_PATH)?.body))).toMatchObject({ name: "report.pdf", size: PDF.byteLength });
    });

    it.each([
        ["outside every root", () => join(outside, "other.pdf")],
        ["inside a hidden directory", () => join(root, ".secret", "key.pdf")],
        ["a symlink that escapes the root", () => join(root, "escape.pdf")],
    ])("rejects a path %s", async (_label, path) => {
        const { canvas, calls } = fakeNetwork([]);
        await expect(run(submissionTools, "canvas_submit_assignment", pathArgs(path()), canvas, [root]))
            .rejects.toThrow(/outside CANVAS_UPLOAD_ROOTS or inside a hidden directory/);
        expect(calls).toHaveLength(0);
    });

    it("is disabled when no upload roots are configured", async () => {
        const { canvas } = fakeNetwork([]);
        await expect(run(submissionTools, "canvas_submit_assignment", pathArgs(join(root, "report.pdf")), canvas, []))
            .rejects.toThrow(/CANVAS_UPLOAD_ROOTS is not set/);
    });
});

describe("canvas_upload_file", () => {
    it("uploads to the user's files and renames on duplicate by default", async () => {
        const { canvas, calls } = fakeNetwork([
            on("POST", `${API}/users/self/files`, () => json(200, { upload_url: UPLOAD_URL, upload_params: { key: "k" } })),
            on("POST", UPLOAD_URL, () => json(201, fileJson())),
        ]);

        const result = await run(fileTools, "canvas_upload_file", {
            target: "user",
            content_base64: PDF_BASE64,
            filename: "report.pdf",
            parent_folder_path: "uploads",
        }, canvas);

        expect(JSON.parse(String(calls[0]?.body))).toEqual({
            name: "report.pdf",
            size: PDF.byteLength,
            parent_folder_path: "uploads",
            on_duplicate: "rename",
        });
        expect(result.structuredContent).toMatchObject({ id: "900", size: PDF.byteLength });
        expect(result.content[0]?.text).not.toContain("verifier");
    });

    it("uses the course files endpoint and requires course_id", async () => {
        const { canvas, calls } = fakeNetwork([
            on("POST", `${API}/courses/5/files`, () => json(200, { upload_url: UPLOAD_URL, upload_params: {} })),
            on("POST", UPLOAD_URL, () => json(201, fileJson())),
        ]);

        await run(fileTools, "canvas_upload_file", {
            target: "course",
            course_id: "5",
            content_base64: PDF_BASE64,
            filename: "report.pdf",
        }, canvas);
        expect(calls[0]?.url).toBe(`${API}/courses/5/files`);

        await expect(run(fileTools, "canvas_upload_file", {
            target: "course",
            content_base64: PDF_BASE64,
            filename: "report.pdf",
        }, canvas)).rejects.toThrow(/course_id is required/);
    });

    it("returns an upload slot without sending bytes when only filename and size are given", async () => {
        const { canvas, calls } = fakeNetwork([uploadSlot]);

        const result = await run(fileTools, "canvas_upload_file", {
            target: "submission",
            course_id: "5",
            assignment_id: "10",
            filename: "big.pdf",
            size: 50_000_000,
        }, canvas);

        expect(calls).toHaveLength(1);
        expect(JSON.parse(String(calls[0]?.body))).toEqual({ name: "big.pdf", size: 50_000_000 });
        expect(result.structuredContent).toMatchObject({
            upload_url: UPLOAD_URL,
            upload_params: { signature: "sig-123" },
            file_param: "file",
        });
    });

    it("confirms a client-side upload redirect only on the Canvas origin", async () => {
        const confirm = `${API}/files/900/create_success?uuid=abc`;
        const { canvas } = fakeNetwork([on("GET", confirm, () => new Response(
            '{"id":9223372036854775807,"display_name":"large.txt"}',
        ))]);

        const ok = await run(fileTools, "canvas_upload_file", { target: "user", confirm_location: confirm }, canvas);
        expect(ok.structuredContent).toMatchObject({ id: "9223372036854775807" });

        await expect(run(fileTools, "canvas_upload_file", {
            target: "user",
            confirm_location: "https://evil.example/api/v1/files/1",
        }, canvas)).rejects.toThrow(/outside the configured Canvas origin/);
    });

    it.each([
        ["malformed base64", "not base64!", /not valid base64/],
        ["an empty file", "", /empty file/],
    ])("rejects %s", async (_label, content_base64, message) => {
        const { canvas } = fakeNetwork([]);
        await expect(run(fileTools, "canvas_upload_file", {
            target: "user",
            content_base64,
            filename: "x.pdf",
        }, canvas)).rejects.toThrow(message);
    });
});
