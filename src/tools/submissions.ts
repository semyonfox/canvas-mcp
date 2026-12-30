import { z } from "zod";
import { DAY_MS } from "./canvas-date.js";
import { canvasId, canvasUserId } from "./canvas-id.js";
import { gradeSubmissionTool } from "./grade-submission.js";
import { submitTools } from "./submit-assignment.js";
import { defineTools, jsonResult } from "./types.js";

const submissionStudentId = z.union([z.literal("self"), z.literal("all"), canvasId]);

// include[]=read_state makes Canvas mark the submission read, so read tools only take these
const submissionInclude = z.enum([
    "submission_history",
    "submission_comments",
    "submission_html_comments",
    "rubric_assessment",
    "full_rubric_assessment",
    "assignment",
    "total_scores",
    "visibility",
    "course",
    "user",
    "group",
    "sub_assignment_submissions",
    "peer_review_submissions",
    "student_entered_score",
]);

const submissionState = z.enum(["submitted", "unsubmitted", "graded", "pending_review"]);

const PEER_REVIEW_PLANNER_TYPES = new Set(["assessment_request", "peer_review_sub_assignment"]);

const readTools = defineTools(
    {
        name: "canvas_get_my_submission",
        description:
            "The raw Canvas submission object for one of the authenticated student's assignments: what was handed in, when, and its files. Use canvas_get_assignment_feedback for marks, comments, rubric or attempts left. Supports include[] for submission_comments, rubric_assessment, and submission_history.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            include: z.array(submissionInclude).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submission = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/self`,
                { include: args.include },
            );
            return jsonResult(submission);
        },
    },
    {
        name: "canvas_list_my_submissions",
        title: "Canvas: List Course Submissions",
        description:
            "List the authenticated student's submissions for a course. Canvas returns the caller's submissions when student_ids is omitted; use student_ids only when the token is permitted to view another student or all students.",
        inputSchema: z.object({
            course_id: canvasId,
            student_ids: z.array(submissionStudentId).optional(),
            workflow_state: submissionState.optional(),
            include: z.array(submissionInclude).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submissions = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/students/submissions`,
                {
                    per_page: 100,
                    student_ids: args.student_ids,
                    workflow_state: args.workflow_state,
                    include: args.include,
                },
            );
            return jsonResult(submissions);
        },
    },
    {
        name: "canvas_get_submission_comments",
        description:
            "One submission with its comments. Pass user_id for someone else's that you may see, such as one you peer review or grade. For your own, canvas_get_assignment_feedback returns more.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            user_id: canvasUserId.optional(),
        }),
        handler: async (args, { canvas }) => {
            const userId = args.user_id ?? "self";
            const submission = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/${userId}`,
                {
                    include: ["submission_comments"],
                },
            );
            return jsonResult(submission);
        },
    },
    {
        name: "canvas_list_peer_reviews_todo",
        description:
            "List the authenticated student's incomplete peer reviews from the Canvas planner, from the last 10 years to a year ahead.",
        inputSchema: z.object({}),
        handler: async (_args, { canvas }) => {
            // the REST to-do list never returns peer reviews, the planner lists them as their own types
            const items = await canvas.collectPaginated<Record<string, unknown>>("/api/v1/planner/items", {
                per_page: 100,
                filter: "incomplete_items",
                end_date: new Date(Date.now() + 365 * DAY_MS).toISOString(),
            });
            return jsonResult(items.filter((item) => PEER_REVIEW_PLANNER_TYPES.has(String(item.plannable_type))));
        },
    },
    {
        name: "canvas_list_peer_reviews_for_assignment",
        description:
            "List peer reviews for a specific assignment. Supports include[] for submission comments and user details.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            include: z.array(z.enum(["submission_comments", "user"])).optional(),
        }),
        handler: async (args, { canvas }) => {
            const reviews = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/peer_reviews`,
                {
                    per_page: 100,
                    include: args.include,
                },
            );
            return jsonResult(reviews);
        },
    },
);

const staffTools = defineTools(
    gradeSubmissionTool("canvas_grade_submission"),
    {
        name: "canvas_bulk_grade_submissions",
        writes: "teaching",
        checkWith: "canvas_get_all_students_status",
        staff: true,
        description: "Bulk update grades for multiple submissions on an assignment. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            grade_data: z.record(z.string(), z.object({ posted_grade: z.string() })),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/update_grades`,
                { grade_data: args.grade_data },
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_list_section_submissions",
        staff: true,
        description:
            "List submissions for a section across assignments. student_ids defaults to all students in the section; " +
            "pass specific ids to narrow it. Requires educator permissions.",
        inputSchema: z.object({
            section_id: canvasId,
            student_ids: z.array(submissionStudentId).min(1).optional(),
            assignment_ids: z.array(canvasId).optional(),
            workflow_state: submissionState.optional(),
            include: z.array(submissionInclude).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submissions = await canvas.collectPaginated(
                `/api/v1/sections/${args.section_id}/students/submissions`,
                {
                    per_page: 100,
                    // without student_ids Canvas returns only the caller's own submissions
                    student_ids: args.student_ids ?? ["all"],
                    assignment_ids: args.assignment_ids,
                    workflow_state: args.workflow_state,
                    include: args.include,
                },
            );
            return jsonResult(submissions);
        },
    },
);

// clients see tools in this order
export const submissionTools = [...readTools, ...submitTools, ...staffTools];
