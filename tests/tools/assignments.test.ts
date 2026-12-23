import { describe, it, expect, vi } from "vitest";
import { assignmentTools } from "../../src/tools/assignments.js";
import type { CanvasClient } from "../../src/canvas/client.js";

function findTool(name: string) {
    const tool = assignmentTools.find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    return tool;
}

function fakeCanvas(overrides: Partial<CanvasClient>): CanvasClient {
    return overrides as unknown as CanvasClient;
}

describe("assignment tools", () => {
    it("canvas_list_assignments calls collectPaginated with course and bucket filter", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 10, name: "Essay 1" }]);
        const tool = findTool("canvas_list_assignments");
        const result = await tool.handler(
            { course_id: 5, bucket: "upcoming" },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments",
            expect.objectContaining({ per_page: 100, bucket: "upcoming" }),
        );
        expect(result.content[0].text).toContain("Essay 1");
    });

    it("canvas_list_assignments leaves out secure_params and context_image in both result forms", async () => {
        const collect = vi.fn().mockResolvedValue([{
            id: "10",
            name: "Essay 1",
            secure_params: "eyJhbGciOi.jwt",
            context_image: "https://canvas.example/course.png",
        }]);
        const result = await findTool("canvas_list_assignments").handler(
            { course_id: "5" },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(result.content[0].text).toBe('[{"id":"10","name":"Essay 1"}]');
        expect(result.structuredContent).toEqual([{ id: "10", name: "Essay 1" }]);
    });

    it("canvas_get_assignment hits the single-assignment endpoint", async () => {
        const get = vi.fn().mockResolvedValue({ id: 20, name: "Midterm" });
        const tool = findTool("canvas_get_assignment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 20 },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/20",
            expect.any(Object),
        );
        expect(result.content[0].text).toContain("Midterm");
    });

    it("canvas_list_assignment_groups calls collectPaginated for a course", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 3, name: "Homework" }]);
        const tool = findTool("canvas_list_assignment_groups");
        const result = await tool.handler(
            { course_id: 5 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignment_groups",
            expect.objectContaining({ per_page: 100 }),
        );
        expect(result.content[0].text).toContain("Homework");
    });

    it("canvas_list_missing_assignments paginates missing_submissions", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 55, name: "Lab Report" }]);
        const tool = findTool("canvas_list_missing_assignments");
        const result = await tool.handler(
            {},
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/users/self/missing_submissions",
            expect.objectContaining({ per_page: 100 }),
        );
        expect(result.content[0].text).toContain("Lab Report");
    });

    it("canvas_list_missing_assignments rejects a filter Canvas would silently ignore", () => {
        const schema = findTool("canvas_list_missing_assignments").inputSchema;
        expect(schema.safeParse({ filter: ["submitable"] }).success).toBe(false);
        expect(schema.safeParse({ filter: ["submittable", "current_grading_period"] }).success).toBe(true);
    });

    it("canvas_create_assignment posts to assignments endpoint", async () => {
        const post = vi.fn().mockResolvedValue({ id: 99, name: "New Essay" });
        const tool = findTool("canvas_create_assignment");
        const result = await tool.handler(
            { course_id: 5, name: "New Essay", points_possible: 100 },
            { canvas: fakeCanvas({ post }) },
        );
        expect(post).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments",
            expect.objectContaining({ assignment: expect.objectContaining({ name: "New Essay", points_possible: 100 }) }),
        );
        expect(result.content[0].text).toContain("New Essay");
    });

    it("canvas_update_assignment puts to single assignment endpoint", async () => {
        const put = vi.fn().mockResolvedValue({ id: 20, name: "Updated Midterm" });
        const tool = findTool("canvas_update_assignment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 20, name: "Updated Midterm" },
            { canvas: fakeCanvas({ put }) },
        );
        expect(put).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/20",
            expect.objectContaining({ assignment: expect.objectContaining({ name: "Updated Midterm" }) }),
        );
        expect(result.content[0].text).toContain("Updated Midterm");
    });

    it("canvas_update_assignment forwards a null due_at so Canvas clears the date", async () => {
        const put = vi.fn().mockResolvedValue({ id: "20", due_at: null });
        const tool = findTool("canvas_update_assignment");
        await tool.handler(
            tool.inputSchema.parse({ course_id: "5", assignment_id: "20", due_at: null }),
            { canvas: fakeCanvas({ put }) },
        );
        expect(put).toHaveBeenCalledWith("/api/v1/courses/5/assignments/20", { assignment: { due_at: null } });
    });

    it("canvas_update_assignment rejects a call that would send an empty update", () => {
        const tool = findTool("canvas_update_assignment");
        expect(tool.inputSchema.safeParse({ course_id: "5", assignment_id: "20" }).success).toBe(false);
        expect(tool.inputSchema.safeParse({ course_id: "5", assignment_id: "20", name: "" }).success).toBe(false);
        expect(tool.inputSchema.safeParse({ course_id: "5", assignment_id: "20", due_at: "" }).success).toBe(false);
    });

    it("assignment date fields reject strings Canvas would cast to nil", () => {
        const update = findTool("canvas_update_assignment").inputSchema;
        expect(update.safeParse({ course_id: "5", assignment_id: "20", due_at: "next friday" }).success).toBe(false);
        expect(update.safeParse({ course_id: "5", assignment_id: "20", due_at: "2026-12-25T23:59:00Z" }).success).toBe(true);
        const create = findTool("canvas_create_assignment").inputSchema;
        expect(create.safeParse({ course_id: "5", name: "Essay", due_at: "25/12/2026" }).success).toBe(false);
        const bulk = findTool("canvas_bulk_update_assignment_dates").inputSchema;
        expect(
            bulk.safeParse({
                course_id: "5",
                assignment_dates: [{ id: "10", all_dates: [{ base: true, lock_at: "tomorrow" }] }],
            }).success,
        ).toBe(false);
    });

    it("canvas_delete_assignment deletes from assignment endpoint", async () => {
        const del = vi.fn().mockResolvedValue({ id: 20, workflow_state: "deleted" });
        const tool = findTool("canvas_delete_assignment");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 20 },
            { canvas: fakeCanvas({ delete: del }) },
        );
        expect(del).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/20",
        );
        expect(result.content[0].text).toContain("deleted");
    });

    it("canvas_create_assignment_group posts to assignment_groups endpoint", async () => {
        const post = vi.fn().mockResolvedValue({ id: 7, name: "Projects" });
        const tool = findTool("canvas_create_assignment_group");
        const result = await tool.handler(
            { course_id: 5, name: "Projects", group_weight: 40 },
            { canvas: fakeCanvas({ post }) },
        );
        expect(post).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignment_groups",
            expect.objectContaining({ name: "Projects", group_weight: 40 }),
        );
        expect(result.content[0].text).toContain("Projects");
    });

    it("canvas_bulk_update_assignment_dates sends Canvas all_dates structures", async () => {
        const put = vi.fn().mockResolvedValue({ progress: "queued" });
        const tool = findTool("canvas_bulk_update_assignment_dates");
        const dates = [{
            id: "10",
            all_dates: [{
                id: "20",
                due_at: "2026-05-01T12:00:00Z",
                unlock_at: null,
            }],
        }];
        const result = await tool.handler(
            tool.inputSchema.parse({ course_id: 5, assignment_dates: dates }),
            { canvas: fakeCanvas({ put }) },
        );
        expect(put).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/bulk_update",
            [{
                id: "10",
                all_dates: [{
                id: "20",
                due_at: "2026-05-01T12:00:00Z",
                unlock_at: null,
                }],
            }],
        );
        expect(result.content[0].text).toContain("queued");
    });

    it("canvas_bulk_update_assignment_dates rejects a malformed base-and-override date", () => {
        const tool = findTool("canvas_bulk_update_assignment_dates");
        expect(
            tool.inputSchema.safeParse({
                course_id: "5",
                assignment_dates: [{
                    id: "10",
                    all_dates: [{ id: "20", base: true }],
                }],
            }).success,
        ).toBe(false);
    });

    it("canvas_assign_peer_review posts to a submission's peer_reviews endpoint", async () => {
        const post = vi.fn().mockResolvedValue({ id: 42, workflow_state: "assigned" });
        const tool = findTool("canvas_assign_peer_review");
        const result = await tool.handler(
            { course_id: 5, assignment_id: 20, submission_id: 102, user_id: 101 },
            { canvas: fakeCanvas({ post }) },
        );
        expect(post).toHaveBeenCalledWith(
            "/api/v1/courses/5/assignments/20/submissions/102/peer_reviews",
            { user_id: 101 },
        );
        expect(result.content[0].text).toContain("assigned");
    });

});
