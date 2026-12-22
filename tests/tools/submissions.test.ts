import { describe, it, expect, vi } from "vitest";
import { submissionTools } from "../../src/tools/submissions.js";
import type { CanvasClient } from "../../src/canvas/client.js";
import { CanvasError } from "../../src/canvas/errors.js";

function findTool(name: string) {
    const tool = submissionTools.find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    return tool;
}

function fakeCanvas(overrides: Partial<CanvasClient>): CanvasClient {
    return overrides as unknown as CanvasClient;
}

const BASE = "/api/v1/courses/5/assignments/10";
const uploadArgs = { course_id: "5", assignment_id: "10", content_base64: "JVBERg==", filename: "a.pdf" };

function uploadAssignmentGet(files: (path: string) => Promise<unknown> = () => Promise.resolve({})) {
    return vi.fn((path: string) => {
        if (path === BASE) return Promise.resolve({ submission_types: ["online_upload"] });
        if (path === `${BASE}/submissions/self`) return Promise.resolve({});
        return files(path);
    });
}

describe("submission tools", () => {
    it("canvas_get_my_submission hits the self submission endpoint", async () => {
        const get = vi.fn().mockResolvedValue({ id: 101, score: 88, workflow_state: "graded" });
        const tool = findTool("canvas_get_my_submission");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10 },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions/self",
            expect.any(Object),
        );
        expect(result.content[0].text).toContain("graded");
    });

    it("canvas_list_my_submissions omits student_ids so Canvas defaults to the caller", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 202, assignment_id: 10, workflow_state: "submitted" }]);
        const tool = findTool("canvas_list_my_submissions");
        const result = await tool.handler(
            { course_id: 5 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/5/students/submissions",
            { per_page: 100 },
        );
        expect(result.content[0].text).toContain("submitted");
    });

    it("canvas_list_my_submissions forwards permitted explicit student filters", async () => {
        const collect = vi.fn().mockResolvedValue([]);
        const tool = findTool("canvas_list_my_submissions");
        await tool.handler(
            { course_id: 5, student_ids: ["all"], workflow_state: "graded" },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/5/students/submissions",
            expect.objectContaining({ student_ids: ["all"], workflow_state: "graded" }),
        );
    });

    it("canvas_get_submission_comments wraps include submission_comments", async () => {
        const get = vi.fn().mockResolvedValue({ id: 303, submission_comments: [{ comment: "Nice work" }] });
        const tool = findTool("canvas_get_submission_comments");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10 },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions/self",
            expect.objectContaining({ include: ["submission_comments"] }),
        );
        expect(result.content[0].text).toContain("Nice work");
    });

    it("canvas_list_peer_reviews_todo keeps only peer-review planner items", async () => {
        const collect = vi.fn().mockResolvedValue([
            { plannable_type: "assessment_request", plannable: { title: "Lab Report" } },
            { plannable_type: "peer_review_sub_assignment", plannable: { title: "Essay review" } },
            { plannable_type: "assignment", plannable: { title: "Essay" } },
        ]);
        const tool = findTool("canvas_list_peer_reviews_todo");
        const result = await tool.handler(
            {},
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/planner/items",
            expect.objectContaining({ filter: "incomplete_items" }),
        );
        expect(result.structuredContent).toEqual([
            { plannable_type: "assessment_request", plannable: { title: "Lab Report" } },
            { plannable_type: "peer_review_sub_assignment", plannable: { title: "Essay review" } },
        ]);
    });

    it("never lets a read tool ask Canvas for read_state, which marks submissions read", () => {
        for (const name of ["canvas_get_my_submission", "canvas_list_my_submissions", "canvas_list_section_submissions"]) {
            const parsed = findTool(name).inputSchema.safeParse({
                course_id: "1", assignment_id: "2", section_id: "3", include: ["read_state"],
            });
            expect(parsed.success, name).toBe(false);
        }
    });

    it("canvas_list_peer_reviews_for_assignment calls collectPaginated on peer_reviews endpoint", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 404, assessor_id: 11 }]);
        const tool = findTool("canvas_list_peer_reviews_for_assignment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/peer_reviews",
            expect.objectContaining({ per_page: 100 }),
        );
        expect(result.content[0].text).toContain("assessor_id");
    });

    it("canvas_submit_assignment posts text entry submission", async () => {
        const post = vi.fn().mockResolvedValue({ id: 501, submission_type: "online_text_entry" });
        const get = vi.fn().mockResolvedValue({ submission_types: ["online_text_entry", "online_url"] });
        const tool = findTool("canvas_submit_assignment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10, submission_type: "online_text_entry", body: "My answer" },
            { canvas: fakeCanvas({ post, get }) },
        );
        expect(post).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions",
            expect.objectContaining({
                submission: expect.objectContaining({ submission_type: "online_text_entry", body: "My answer" }),
            }),
        );
        expect(result.content[0].text).toContain("online_text_entry");
    });

    it("canvas_submit_assignment posts url submission", async () => {
        const post = vi.fn().mockResolvedValue({ id: 502, submission_type: "online_url" });
        const get = vi.fn().mockResolvedValue({ submission_types: ["online_text_entry", "online_url"] });
        const tool = findTool("canvas_submit_assignment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10, submission_type: "online_url", url: "https://example.com" },
            { canvas: fakeCanvas({ post, get }) },
        );
        expect(post).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions",
            expect.objectContaining({
                submission: expect.objectContaining({ submission_type: "online_url", url: "https://example.com" }),
            }),
        );
        expect(result.content[0].text).toContain("online_url");
    });

    it("canvas_grade_submission puts grade to submission endpoint", async () => {
        const put = vi.fn().mockResolvedValue({ id: 601, grade: "A", workflow_state: "graded" });
        const tool = findTool("canvas_grade_submission");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10, user_id: 42, posted_grade: "A" },
            { canvas: fakeCanvas({ put }) },
        );
        expect(put).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions/42",
            expect.objectContaining({
                submission: expect.objectContaining({ posted_grade: "A" }),
            }),
        );
        expect(result.content[0].text).toContain("graded");
    });

    it("canvas_grade_submission can excuse a student", async () => {
        const put = vi.fn().mockResolvedValue({ id: 602, excused: true });
        const tool = findTool("canvas_grade_submission");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10, user_id: 42, excuse: true },
            { canvas: fakeCanvas({ put }) },
        );
        expect(put).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions/42",
            expect.objectContaining({
                submission: expect.objectContaining({ excuse: true }),
            }),
        );
        expect(result.content[0].text).toContain("excused");
    });

    it("canvas_bulk_grade_submissions posts to update_grades endpoint", async () => {
        const post = vi.fn().mockResolvedValue({ progress: { workflow_state: "queued" } });
        const tool = findTool("canvas_bulk_grade_submissions");
        const gradeData = { "42": { posted_grade: "B+" }, "43": { posted_grade: "A-" } };
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10, grade_data: gradeData },
            { canvas: fakeCanvas({ post }) },
        );
        expect(post).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions/update_grades",
            expect.objectContaining({ grade_data: gradeData }),
        );
        expect(result.content[0].text).toContain("queued");
    });

    it("canvas_post_submission_comment puts comment on submission", async () => {
        const put = vi.fn().mockResolvedValue({ id: 701, submission_comments: [{ comment: "Well done!" }] });
        const tool = findTool("canvas_post_submission_comment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 10, user_id: 42, comment: "Well done!" },
            { canvas: fakeCanvas({ put }) },
        );
        expect(put).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/10/submissions/42",
            expect.objectContaining({
                comment: { text_comment: "Well done!" },
            }),
        );
        expect(result.content[0].text).toContain("Well done!");
    });

    it("canvas_list_section_submissions asks for every student so a teacher does not get only their own", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 801, user_id: 42, workflow_state: "graded" }]);
        const tool = findTool("canvas_list_section_submissions");
        const result = await tool.handler(
            { section_id: 99 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/sections/99/students/submissions",
            { per_page: 100, student_ids: ["all"] },
        );
        expect(result.content[0].text).toContain("graded");
    });

    it("canvas_list_section_submissions filters by assignment_ids and workflow_state", async () => {
        const collect = vi.fn().mockResolvedValue([]);
        const tool = findTool("canvas_list_section_submissions");
        await tool.handler(
            { section_id: 99, student_ids: ["42"], assignment_ids: [10, 11], workflow_state: "submitted" },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/sections/99/students/submissions",
            expect.objectContaining({ student_ids: ["42"], assignment_ids: [10, 11], workflow_state: "submitted" }),
        );
    });

    it("canvas_submit_assignment sends a repeated file id once so its copy is not reported missing", async () => {
        const get = uploadAssignmentGet(() => Promise.resolve({ filename: "a.pdf", size: 4 }));
        const post = vi.fn().mockResolvedValue({ attachments: [{ id: "950", filename: "a.pdf", size: 4 }] });
        const result = await findTool("canvas_submit_assignment").handler(
            { course_id: "5", assignment_id: "10", submission_type: "online_upload", file_ids: ["900", "900"] },
            { canvas: fakeCanvas({ get, post }) },
        );
        expect(post.mock.calls[0]?.[1]).toMatchObject({ submission: { file_ids: ["900"] } });
        expect(result.isError).toBeUndefined();
        expect(result.structuredContent).toMatchObject({ copied_file_ids: { "900": "950" } });
    });

    it("canvas_submit_assignment says the attachment check failed, not that the file is missing, when Canvas throttles", async () => {
        const get = uploadAssignmentGet(() => Promise.reject(new CanvasError(429, "Canvas GET failed: throttled")));
        const post = vi.fn().mockResolvedValue({ attachments: [{ id: "950", filename: "a.pdf", size: 4 }] });
        const result = await findTool("canvas_submit_assignment").handler(
            { course_id: "5", assignment_id: "10", submission_type: "online_upload", file_ids: ["900"] },
            { canvas: fakeCanvas({ get, post }) },
        );
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain("checking its attachments failed");
    });

    it("canvas_submit_assignment returns the uploaded file id when the submission after it fails", async () => {
        const uploadFile = vi.fn().mockResolvedValue({ id: "900", filename: "a.pdf", size: 4 });
        const post = vi.fn().mockRejectedValue(new CanvasError(500, "Canvas POST failed: boom"));
        const result = await findTool("canvas_submit_assignment").handler(
            { ...uploadArgs, submission_type: "online_upload" },
            { canvas: fakeCanvas({ get: uploadAssignmentGet(), post, uploadFile }) },
        );
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ uploaded_file_id: "900" });
        expect(result.content[0]?.text).toContain("Pass 900 in file_ids");
        expect(result.content[0]?.text).toContain("may still have been recorded");
    });

    it("canvas_post_submission_comment returns the uploaded file id when Canvas rejects the comment", async () => {
        const uploadFile = vi.fn().mockResolvedValue({ id: "950" });
        const put = vi.fn().mockRejectedValue(new CanvasError(400, "Canvas PUT failed: attempt is invalid"));
        const result = await findTool("canvas_post_submission_comment").handler(
            { ...uploadArgs, comment: "appendix" },
            { canvas: fakeCanvas({ put, uploadFile }) },
        );
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ uploaded_file_id: "950" });
        expect(result.content[0]?.text).not.toContain("may still have been recorded");
    });

    it("rejects write calls that would change nothing or drop inputs before any request", () => {
        const grade = findTool("canvas_grade_submission").inputSchema;
        expect(grade.safeParse({ course_id: "5", assignment_id: "10", user_id: "42" }).success).toBe(false);

        const comment = findTool("canvas_post_submission_comment").inputSchema;
        expect(comment.safeParse({ course_id: "5", assignment_id: "10", comment: "  " }).success).toBe(false);
        expect(comment.safeParse({ course_id: "5", assignment_id: "10", comment: "", file_ids: ["9"] }).success).toBe(true);

        const submit = findTool("canvas_submit_assignment").inputSchema;
        const textEntry = { course_id: "5", assignment_id: "10", submission_type: "online_text_entry", body: "see attached" };
        expect(submit.safeParse({ ...textEntry, file_ids: ["55"] }).success).toBe(false);
        expect(submit.safeParse({ ...textEntry, content_base64: "AAAA", filename: "a.pdf" }).success).toBe(false);
        expect(submit.safeParse(textEntry).success).toBe(true);
    });
});
