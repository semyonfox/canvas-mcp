import { z } from "zod";
import { canvasDateTime } from "./canvas-date.js";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

const assignmentDate = z.object({
    base: z.boolean().optional(),
    due_at: canvasDateTime.nullable().optional(),
    lock_at: canvasDateTime.nullable().optional(),
    unlock_at: canvasDateTime.nullable().optional(),
    title: z.string().optional(),
    id: canvasId.optional(),
}).refine(
    (date) => (date.base === true) !== (date.id !== undefined),
    "Each assignment date must be either the base date (base: true) or an override date (id), not both.",
);

export const assignmentTools = defineTools(
    {
        name: "canvas_list_assignments",
        description:
            "List the assignments of one course, with optional bucket filter (upcoming, overdue, past, etc.) and search. For what is due or missing across courses use canvas_list_my_coursework.",
        inputSchema: z.object({
            course_id: canvasId,
            bucket: z
                .enum(["past", "overdue", "undated", "ungraded", "unsubmitted", "upcoming", "future"])
                .optional(),
            include: z.array(z.string()).optional(),
            search_term: z.string().optional(),
        }),
        handler: async (args, { canvas }) => {
            const assignments = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/assignments`,
                {
                    per_page: 100,
                    bucket: args.bucket,
                    include: args.include,
                    search_term: args.search_term || undefined,
                },
            );
            return jsonResult(assignments);
        },
    },
    {
        name: "canvas_get_assignment",
        description: "Get one assignment: its brief, due and lock dates, points, accepted file types and rubric. For marks, feedback or attempts left use canvas_get_assignment_feedback.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const assignment = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`,
                { include: args.include },
            );
            return jsonResult(assignment);
        },
    },
    {
        name: "canvas_list_assignment_groups",
        description: "List assignment groups for a course, optionally including assignments and submissions.",
        inputSchema: z.object({
            course_id: canvasId,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const groups = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/assignment_groups`,
                {
                    per_page: 100,
                    include: args.include,
                },
            );
            return jsonResult(groups);
        },
    },
    {
        name: "canvas_list_missing_assignments",
        description:
            "Canvas's raw list of the authenticated student's past-due work with no submission, including work that can't be handed in online. To see what is still to hand in, use canvas_list_my_coursework.",
        inputSchema: z.object({
            course_ids: z.array(canvasId).optional(),
            include: z.array(z.enum(["planner_overrides", "course"])).optional(),
            filter: z.array(z.enum(["submittable", "current_grading_period"])).optional(),
        }),
        handler: async (args, { canvas }) => {
            const missing = await canvas.collectPaginated("/api/v1/users/self/missing_submissions", {
                per_page: 100,
                course_ids: args.course_ids,
                include: args.include,
                filter: args.filter,
            });
            return jsonResult(missing);
        },
    },

    {
        name: "canvas_create_assignment",
        writes: "teaching",
        checkWith: "canvas_list_assignments",
        staff: true,
        description: "Create a new assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            name: z.string(),
            submission_types: z.array(z.string()).optional(),
            due_at: canvasDateTime.optional(),
            points_possible: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const assignment = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignments`,
                {
                    assignment: {
                        name: args.name,
                        submission_types: args.submission_types,
                        due_at: args.due_at,
                        points_possible: args.points_possible,
                    },
                },
            );
            return jsonResult(assignment);
        },
    },
    {
        name: "canvas_update_assignment",
        writes: "teaching",
        checkWith: "canvas_get_assignment",
        staff: true,
        description: "Update an existing assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            name: z.string().min(1).optional(),
            due_at: canvasDateTime.nullable().optional(),
            points_possible: z.number().optional(),
        }).refine(
            (args) => args.name !== undefined || args.due_at !== undefined || args.points_possible !== undefined,
            "Provide at least one of name, due_at or points_possible to update.",
        ),
        handler: async (args, { canvas }) => {
            const assignment = await canvas.put(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`,
                {
                    assignment: {
                        name: args.name,
                        // null is forwarded so Canvas clears the due date
                        due_at: args.due_at,
                        points_possible: args.points_possible,
                    },
                },
            );
            return jsonResult(assignment);
        },
    },
    {
        name: "canvas_delete_assignment",
        writes: "teaching",
        checkWith: "canvas_list_assignments",
        staff: true,
        description: "Delete an assignment from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_create_assignment_group",
        writes: "teaching",
        checkWith: "canvas_list_assignment_groups",
        staff: true,
        description: "Create an assignment group in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            name: z.string(),
            group_weight: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const group = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignment_groups`,
                {
                    name: args.name,
                    group_weight: args.group_weight,
                },
            );
            return jsonResult(group);
        },
    },
    {
        name: "canvas_bulk_update_assignment_dates",
        writes: "teaching",
        checkWith: "canvas_list_assignments with include=[\"all_dates\"]",
        staff: true,
        description:
            "Bulk-update assignment dates using each assignment's all_dates data. Returns an asynchronous Canvas Progress object; call canvas_get_progress with its id to monitor completion. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_dates: z.array(z.object({
                id: canvasId,
                all_dates: z.array(assignmentDate).min(1),
            })).min(1),
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.put(
                `/api/v1/courses/${args.course_id}/assignments/bulk_update`,
                args.assignment_dates,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_assign_peer_review",
        writes: "teaching",
        checkWith: "canvas_list_peer_reviews_for_assignment",
        staff: true,
        description:
            "Assign a user as the peer reviewer for a specific assignment submission. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            submission_id: canvasId,
            user_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const review = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/${args.submission_id}/peer_reviews`,
                { user_id: args.user_id },
            );
            return jsonResult(review);
        },
    },
);
