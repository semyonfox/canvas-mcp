import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasClient } from "../../src/canvas/client.js";
import { courseworkTools } from "../../src/tools/coursework.js";

const NOW = Date.parse("2026-10-21T12:00:00Z");

function plannerItem(overrides: Record<string, unknown>, submissions: Record<string, boolean> | false, plannable: Record<string, unknown>) {
    return {
        course_id: "5",
        context_name: "CT216 Software Engineering",
        plannable_type: "assignment",
        html_url: "/courses/5/assignments/1",
        planner_override: null,
        submissions,
        plannable,
        ...overrides,
    };
}

const planner = [
    plannerItem({ plannable_id: "1" }, { submitted: false }, { title: "Lab 4", due_at: "2026-10-25T23:59:00Z", points_possible: 10 }),
    plannerItem({ plannable_id: "2" }, { submitted: false, missing: true }, { title: "Lab 3", due_at: "2026-10-18T23:59:00Z" }),
    plannerItem({ plannable_id: "3" }, { submitted: false }, { title: "Lab 3b", due_at: "2026-10-20T23:59:00Z" }),
    plannerItem({ plannable_id: "4" }, { submitted: true, late: true }, { title: "Essay", due_at: "2026-10-19T23:59:00Z" }),
    plannerItem({ plannable_id: "5" }, { submitted: true, graded: true, has_feedback: true }, { title: "Quiz 1" }),
    plannerItem({ plannable_id: "6", planner_override: { marked_complete: true } }, { submitted: false }, { title: "Paper handin", due_at: "2026-10-26T10:00:00Z" }),
    plannerItem({ plannable_id: "7", plannable_type: "quiz" }, { submitted: false }, { title: "Quiz 2", due_at: "2026-10-23T10:00:00Z", assignment_id: "70" }),
    plannerItem({ plannable_id: "8", plannable_type: "announcement" }, false, { title: "Welcome" }),
];

const missing = [
    { id: "2", name: "Lab 3", course_id: "5", due_at: "2026-10-18T23:59:00Z", course: { name: "CT216 Software Engineering" } },
    { id: "40", name: "Old project", course_id: "9", due_at: "2026-09-01T23:59:00Z", course: { name: "CT2106 OOP" } },
];

function run(args: Record<string, unknown>, plannerRows: unknown[] = planner, missingRows: unknown[] = missing) {
    const collectPaginated = vi.fn(async (path: string) => (path === "/api/v1/planner/items" ? plannerRows : missingRows));
    const tool = courseworkTools[0]!;
    const canvas = { collectPaginated } as unknown as CanvasClient;
    return { collectPaginated, result: tool.handler(tool.inputSchema.parse(args), { canvas }) };
}

interface Row { title: string; status: string; assignment_id?: string }

describe("canvas_list_my_coursework", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    it("lists work still to hand in, oldest due first, merging Canvas's missing list", async () => {
        const { result, collectPaginated } = run({});
        const body = (await result).structuredContent as { items: Row[]; counts: Record<string, number> };

        expect(body.items.map((row) => [row.title, row.status])).toEqual([
            ["Old project", "missing"],
            ["Lab 3", "missing"],
            ["Lab 3b", "overdue"],
            ["Quiz 2", "not_submitted"],
            ["Lab 4", "not_submitted"],
        ]);
        expect(body.counts).toEqual({ missing: 2, overdue: 1, not_submitted: 2 });
        expect(body.items.find((row) => row.title === "Quiz 2")?.assignment_id).toBe("70");

        expect(collectPaginated).toHaveBeenCalledWith("/api/v1/planner/items", {
            per_page: 100,
            start_date: "2026-10-14T12:00:00.000Z",
            end_date: "2026-11-04T12:00:00.000Z",
        });
    });

    it("shows every submittable item with status=all and skips non-submittable planner entries", async () => {
        const body = (await run({ status: "all" }).result).structuredContent as { items: Row[] };
        const statuses = Object.fromEntries(body.items.map((row) => [row.title, row.status]));

        expect(statuses).toMatchObject({ "Essay": "submitted_late", "Quiz 1": "graded", "Paper handin": "not_submitted" });
        expect(statuses).not.toHaveProperty("Welcome");
    });

    it("keeps graded work on the todo list while Canvas still marks it missing or asks for a redo", async () => {
        // a missing-submission late policy scores the item and sets graded, and a reassign leaves graded set
        const rows = [
            plannerItem({ plannable_id: "11" }, { submitted: false, graded: true, missing: true }, { title: "Auto-zeroed lab", due_at: "2026-10-15T23:59:00Z" }),
            plannerItem({ plannable_id: "12" }, { submitted: true, graded: true, redo_request: true }, { title: "Reassigned essay", due_at: "2026-10-16T23:59:00Z" }),
            plannerItem({ plannable_id: "13" }, { submitted: true, graded: true, excused: true, missing: false }, { title: "Excused lab", due_at: "2026-10-17T23:59:00Z" }),
        ];
        const autoZeroed = { id: "11", name: "Auto-zeroed lab", course_id: "5", due_at: "2026-10-15T23:59:00Z" };
        const body = (await run({}, rows, [autoZeroed]).result).structuredContent as { items: Row[] };

        expect(body.items.map((row) => [row.title, row.status])).toEqual([
            ["Auto-zeroed lab", "missing"],
            ["Reassigned essay", "redo_requested"],
        ]);
    });

    it("scopes both Canvas calls to the requested courses", async () => {
        const { result, collectPaginated } = run({ course_ids: ["5"], days_ahead: 3, days_back: 0 });
        await result;
        expect(collectPaginated).toHaveBeenCalledWith("/api/v1/planner/items", expect.objectContaining({
            context_codes: ["course_5"],
            start_date: "2026-10-21T12:00:00.000Z",
        }));
        expect(collectPaginated).toHaveBeenCalledWith("/api/v1/users/self/missing_submissions", expect.objectContaining({
            course_ids: ["5"],
            filter: ["submittable"],
        }));
    });

    it("does not treat an explicit null due date as the planner placement date", async () => {
        const rows = [
            plannerItem(
                { plannable_id: "9", plannable_type: "discussion_topic", plannable_date: "2026-09-01T00:00:00Z" },
                { submitted: false },
                { title: "Undated discussion", due_at: null },
            ),
        ];
        const body = (await run({ status: "all" }, rows, []).result).structuredContent as {
            items: Array<{ title: string; status: string; due_at: string | null }>;
        };
        expect(body.items).toEqual([
            expect.objectContaining({ title: "Undated discussion", status: "not_submitted", due_at: null }),
        ]);
    });

    it("uses the student's overridden due date for assignments, not the base date", async () => {
        const rows = [
            plannerItem(
                { plannable_id: "10", plannable_date: "2026-10-25T23:59:00Z" },
                { submitted: false },
                { title: "Extended lab", due_at: "2026-10-18T23:59:00Z" },
            ),
            plannerItem(
                { plannable_id: "11", plannable_date: "2026-10-19T23:59:00Z" },
                { submitted: false },
                { title: "Section-only lab", due_at: null },
            ),
        ];
        const body = (await run({ status: "all" }, rows, []).result).structuredContent as {
            items: Array<{ title: string; status: string; due_at: string | null }>;
        };
        expect(body.items).toEqual(expect.arrayContaining([
            expect.objectContaining({ title: "Extended lab", status: "not_submitted", due_at: "2026-10-25T23:59:00Z" }),
            expect.objectContaining({ title: "Section-only lab", status: "overdue", due_at: "2026-10-19T23:59:00Z" }),
        ]));
    });

    it("compares zoned due times as instants and keeps a date-only due date until that UTC day ends", async () => {
        const rows = [
            plannerItem({ plannable_id: "21" }, { submitted: false }, { title: "Offset still open", due_at: "2026-10-21T08:00:00-06:00" }),
            plannerItem({ plannable_id: "22" }, { submitted: false }, { title: "Date only today", due_at: "2026-10-21" }),
            plannerItem({ plannable_id: "23" }, { submitted: false }, { title: "Already past", due_at: "2026-10-21T11:00:00Z" }),
            plannerItem({ plannable_id: "24" }, { submitted: false }, { title: "Impossible date", due_at: "2026-02-30T11:00:00Z" }),
        ];
        const body = (await run({ status: "all" }, rows, []).result).structuredContent as {
            items: Array<{ title: string; status: string }>;
        };
        expect(Object.fromEntries(body.items.map((row) => [row.title, row.status]))).toEqual({
            "Offset still open": "not_submitted",
            "Date only today": "not_submitted",
            "Already past": "overdue",
            "Impossible date": "not_submitted",
        });
    });
});
