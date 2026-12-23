import { describe, expect, it } from "vitest";
import { submissionTools } from "../../src/tools/submissions.js";
import {
    API,
    assignment,
    assignmentOnly,
    callTo,
    currentSubmission,
    fakeNetwork,
    fileJson,
    json,
    on,
    PDF,
    PDF_BASE64,
    run,
    SLOT_PATH,
    SUBMIT_PATH,
    submitArgs,
    submitted,
    UPLOAD_URL,
    uploadSlot,
} from "../fixtures/uploads.js";

describe("online_upload submission flow", () => {
    it("uploads with a 201 storage response, then submits and summarises the state", async () => {
        const { canvas, calls } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => json(201, fileJson())),
            submitted,
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", submitArgs, canvas);

        expect(result.isError).toBeUndefined();
        expect(result.structuredContent).toEqual({
            id: "77",
            assignment_id: "10",
            workflow_state: "submitted",
            submission_type: "online_upload",
            submitted_at: "2026-10-21T22:10:00Z",
            attempt: 1,
            late: false,
            missing: false,
            seconds_late: 0,
            attachments: [{ id: "900", display_name: "report.pdf", filename: "report.pdf", size: PDF.byteLength, content_type: "application/pdf" }],
            previous_attempt: 0,
        });
        expect(result.content[0]?.text).not.toContain("verifier");

        const slotRequest = callTo(calls, "POST", SLOT_PATH);
        expect(JSON.parse(String(slotRequest?.body))).toEqual({ name: "report.pdf", size: PDF.byteLength });

        const storage = callTo(calls, "POST", UPLOAD_URL);
        expect(storage?.headers.get("authorization")).toBeNull();
        const form = storage?.body;
        expect(form).toBeInstanceOf(FormData);
        const entries = [...(form as FormData).entries()];
        expect(entries.map(([key]) => key)).toEqual(["filename", "content_type", "signature", "file"]);
        const sent = entries[3]?.[1];
        expect(sent).toBeInstanceOf(File);
        expect(new Uint8Array(await (sent as File).arrayBuffer())).toEqual(PDF);

        const submit = callTo(calls, "POST", SUBMIT_PATH);
        expect(JSON.parse(String(submit?.body))).toEqual({
            submission: { submission_type: "online_upload", file_ids: ["900"] },
        });
    });

    it("follows a 3xx storage redirect with an authenticated confirm GET", async () => {
        const confirm = `${API}/files/900/create_success?uuid=abc`;
        const { canvas, calls } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => new Response(null, { status: 303, headers: { location: confirm } })),
            on("GET", confirm, () => json(200, fileJson())),
            submitted,
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", submitArgs, canvas);

        expect(result.isError).toBeUndefined();
        const confirmCall = calls.find((call) => call.url === confirm);
        expect(confirmCall?.headers.get("authorization")).toBe("Bearer secret-token");
        expect(calls.at(-1)?.url).toBe(SUBMIT_PATH);
    });

    it("fetches the Location when a 201 has no file JSON body", async () => {
        const location = `${API}/files/900`;
        const { canvas } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => new Response("", { status: 201, headers: { location } })),
            on("GET", location, () => json(200, fileJson())),
            submitted,
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", submitArgs, canvas);
        expect(result.isError).toBeUndefined();
    });

    it("refuses to send the token to a redirect outside the Canvas origin", async () => {
        const { canvas, calls } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () =>
                new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } })),
        ]);

        await expect(run(submissionTools, "canvas_submit_assignment", submitArgs, canvas))
            .rejects.toThrow(/outside the configured Canvas origin/);
        expect(calls.some((call) => call.url.startsWith("https://evil.example"))).toBe(false);
    });

    it("stops before submitting when Canvas records a different size", async () => {
        const { canvas, calls } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => json(201, fileJson({ size: 3 }))),
        ]);

        await expect(run(submissionTools, "canvas_submit_assignment", submitArgs, canvas))
            .rejects.toThrow(/recorded file 900 as 3 bytes/);
        expect(callTo(calls, "POST", SUBMIT_PATH)).toBeUndefined();
    });

    it("keeps storage error bodies, which may echo signatures, out of the error", async () => {
        const { canvas } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => new Response("<Error><Signature>sig-123</Signature></Error>", { status: 403 })),
        ]);

        const error = await run(submissionTools, "canvas_submit_assignment", submitArgs, canvas).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe("Canvas file upload to storage failed with HTTP 403.");
    });

    it("rejects a disallowed extension before uploading anything", async () => {
        const { canvas, calls } = fakeNetwork([assignment()]);

        await expect(run(submissionTools, "canvas_submit_assignment", { ...submitArgs, filename: "report.docx" }, canvas))
            .rejects.toThrow(/only accepts pdf/);
        expect(calls.every((call) => call.method === "GET")).toBe(true);
    });

    it("rejects assignments that do not take uploads", async () => {
        const { canvas } = fakeNetwork([assignment({ submission_types: ["online_text_entry"] })]);

        await expect(run(submissionTools, "canvas_submit_assignment", submitArgs, canvas))
            .rejects.toThrow(/does not accept online_upload/);
    });

    it("submits existing file_ids with a comment and re-reads when attachments are absent", async () => {
        const { canvas, calls } = fakeNetwork([
            assignmentOnly(),
            currentSubmission({ attempt: 1, attachments: [fileJson()] }),
            on("POST", SUBMIT_PATH, () => json(201, { id: "77", workflow_state: "submitted", attempt: 2 })),
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_ids: ["900"],
            comment: "final version",
        }, canvas);

        expect(result.isError).toBeUndefined();
        expect(JSON.parse(String(callTo(calls, "POST", SUBMIT_PATH)?.body))).toEqual({
            submission: { submission_type: "online_upload", file_ids: ["900"] },
            comment: { text_comment: "final version" },
        });
        expect(calls.filter((call) => call.url === `${SUBMIT_PATH}/self`)).toHaveLength(2);
        expect(result.structuredContent).toMatchObject({ previous_attempt: 1 });
    });

    it("flags a submission that does not carry the requested file", async () => {
        const { canvas } = fakeNetwork([
            assignment(),
            on("GET", `${API}/files/900`, () => json(200, fileJson())),
            on("POST", SUBMIT_PATH, () =>
                json(201, {
                    id: "77",
                    workflow_state: "submitted",
                    attachments: [fileJson({ id: "111", filename: "other.pdf", display_name: "other.pdf" })],
                })),
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_ids: ["900"],
        }, canvas);

        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain("file(s) 900 are not attached");
    });

    it("accepts copies Canvas attaches under new ids for files reused from an earlier submission", async () => {
        // Canvas can reuse an upload ID and still copy the file under a new ID at submission
        const cs = (id: string, name: string, size: number, displayName = name) =>
            fileJson({ id, filename: name, display_name: displayName, size, "content-type": "text/x-csharp" });
        const { canvas } = fakeNetwork([
            assignment({ allowed_extensions: ["cs"] }),
            on("GET", `${API}/files/3901686`, () => json(200, cs("3901686", "AsteroidFragment.cs", 1210))),
            on("GET", `${API}/files/3946236`, () => json(200, cs("3946236", "Bullet.cs", 427))),
            on("POST", SUBMIT_PATH, () =>
                json(201, {
                    id: "77",
                    workflow_state: "submitted",
                    attachments: [
                        cs("3970580", "Ship.cs", 2048),
                        cs("3970588", "AsteroidFragment.cs", 1210, "AsteroidFragment-2.cs"),
                        cs("3970589", "Bullet.cs", 427, "Bullet-1.cs"),
                    ],
                })),
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_ids: ["3970580", "3901686", "3946236"],
        }, canvas);

        expect(result.isError).toBeUndefined();
        expect(result.structuredContent).toMatchObject({
            copied_file_ids: { "3901686": "3970588", "3946236": "3970589" },
        });
    });

    it("does not count one copy for two requested files with the same name and size", async () => {
        const { canvas } = fakeNetwork([
            assignment(),
            on("GET", `${API}/files/901`, () => json(200, fileJson({ id: "901" }))),
            on("GET", `${API}/files/902`, () => json(200, fileJson({ id: "902" }))),
            on("POST", SUBMIT_PATH, () =>
                json(201, { id: "77", workflow_state: "submitted", attachments: [fileJson({ id: "950", display_name: "report-1.pdf" })] })),
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
            file_ids: ["901", "902"],
        }, canvas);

        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain("file(s) 902 are not attached");
    });

    it("needs file_ids or a file source", async () => {
        const { canvas } = fakeNetwork([]);
        await expect(run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_upload",
        }, canvas)).rejects.toThrow(/needs file_ids, file_path or content_base64/);
    });

    it("combines earlier file_ids with a newly uploaded file", async () => {
        const { canvas, calls } = fakeNetwork([
            assignment(),
            uploadSlot,
            on("POST", UPLOAD_URL, () => json(201, fileJson())),
            on("POST", SUBMIT_PATH, () =>
                json(201, { id: "77", workflow_state: "submitted", attachments: [fileJson({ id: "800" }), fileJson()] })),
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", { ...submitArgs, file_ids: ["800"] }, canvas);

        expect(result.isError).toBeUndefined();
        expect(JSON.parse(String(callTo(calls, "POST", SUBMIT_PATH)?.body)).submission.file_ids).toEqual(["800", "900"]);
    });

    it("resubmits as a new attempt while attempts remain", async () => {
        const { canvas } = fakeNetwork([
            assignment({ allowed_attempts: 2 }, { attempt: 1, workflow_state: "submitted" }),
            uploadSlot,
            on("POST", UPLOAD_URL, () => json(201, fileJson())),
            on("POST", SUBMIT_PATH, () =>
                json(201, { id: "77", workflow_state: "submitted", attempt: 2, attachments: [fileJson()] })),
        ]);

        const result = await run(submissionTools, "canvas_submit_assignment", submitArgs, canvas);
        expect(result.structuredContent).toMatchObject({ attempt: 2, previous_attempt: 1 });
    });

    it("stops before uploading when every attempt is used", async () => {
        const { canvas, calls } = fakeNetwork([
            assignment({ allowed_attempts: 2 }, { attempt: 2, extra_attempts: 0 }),
        ]);

        await expect(run(submissionTools, "canvas_submit_assignment", submitArgs, canvas))
            .rejects.toThrow("Cannot submit: All 2 allowed attempts are used.");
        expect(calls.every((call) => call.method === "GET")).toBe(true);
    });

    it("counts extra attempts and lets a redo request through", async () => {
        const extra = fakeNetwork([
            assignment({ allowed_attempts: 1 }, { attempt: 1, extra_attempts: 1 }),
            on("POST", SUBMIT_PATH, () => json(201, { id: "77", workflow_state: "submitted", attachments: [fileJson()] })),
        ]);
        const fileIdArgs = { course_id: "5", assignment_id: "10", submission_type: "online_upload", file_ids: ["900"] };
        await expect(run(submissionTools, "canvas_submit_assignment", fileIdArgs, extra.canvas)).resolves.toBeDefined();

        const redo = fakeNetwork([
            assignment({ allowed_attempts: 1 }, { attempt: 1, redo_request: true }),
            on("POST", SUBMIT_PATH, () => json(201, { id: "77", workflow_state: "submitted", attachments: [fileJson()] })),
        ]);
        await expect(run(submissionTools, "canvas_submit_assignment", fileIdArgs, redo.canvas)).resolves.toBeDefined();
    });

    it("refuses a locked assignment with Canvas's explanation", async () => {
        const { canvas } = fakeNetwork([
            assignment({ locked_for_user: true, lock_explanation: "This assignment was locked Oct 20 at 23:59." }),
        ]);
        await expect(run(submissionTools, "canvas_submit_assignment", submitArgs, canvas))
            .rejects.toThrow("Cannot submit: The assignment is locked. This assignment was locked Oct 20 at 23:59.");
    });

    it("preflights text entries too", async () => {
        const { canvas, calls } = fakeNetwork([assignment()]);
        await expect(run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "online_text_entry",
            body: "<p>answer</p>",
        }, canvas)).rejects.toThrow(/does not accept online_text_entry/);
        expect(callTo(calls, "POST", SUBMIT_PATH)).toBeUndefined();
    });

    it("still refuses media_recording without calling Canvas", async () => {
        const { canvas, calls } = fakeNetwork([]);
        const result = await run(submissionTools, "canvas_submit_assignment", {
            course_id: "5",
            assignment_id: "10",
            submission_type: "media_recording",
        }, canvas);
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain("Kaltura");
        expect(calls).toHaveLength(0);
    });
});

describe("canvas_post_submission_comment", () => {
    it("lets a student comment on their own attempt with an uploaded file", async () => {
        const commentFiles = `${API}/courses/5/assignments/10/submissions/self/comments/files`;
        const { canvas, calls } = fakeNetwork([
            on("POST", commentFiles, () => json(200, { upload_url: UPLOAD_URL, upload_params: {} })),
            on("POST", UPLOAD_URL, () => json(201, fileJson({ id: "950" }))),
            on("PUT", `${SUBMIT_PATH}/self`, () => json(200, { id: "77" })),
        ]);

        await run(submissionTools, "canvas_post_submission_comment", {
            course_id: "5",
            assignment_id: "10",
            comment: "corrected appendix attached",
            attempt: 2,
            content_base64: PDF_BASE64,
            filename: "report.pdf",
        }, canvas);

        expect(JSON.parse(String(callTo(calls, "PUT", `${SUBMIT_PATH}/self`)?.body))).toEqual({
            comment: { text_comment: "corrected appendix attached", attempt: 2, file_ids: ["950"] },
        });
    });
});
