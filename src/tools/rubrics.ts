import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

const rubricRating = z.object({
    description: z.string().min(1),
    long_description: z.string().optional(),
    points: z.number(),
});

const rubricCriterion = z.object({
    description: z.string().min(1),
    long_description: z.string().optional(),
    criterion_use_range: z.boolean().optional(),
    ratings: z.array(rubricRating).min(1),
});

function indexedHash<T>(items: T[]): Record<string, T> {
    return Object.fromEntries(items.map((item, i) => [String(i), item]));
}

// Canvas compares this flag with the string "1", so a JSON true would store false
function freeFormComments(value: boolean | undefined): { free_form_criterion_comments?: "1" | "0" } {
    return value === undefined ? {} : { free_form_criterion_comments: value ? "1" : "0" };
}

export const rubricTools = defineTools(
    {
        name: "canvas_list_rubrics",
        staff: true,
        description: "List rubrics for a course. Optionally include associations or assessments.",
        inputSchema: z.object({
            course_id: canvasId,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const rubrics = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/rubrics`,
                {
                    per_page: 100,
                    include: args.include,
                },
            );
            return jsonResult(rubrics);
        },
    },
    {
        name: "canvas_get_rubric",
        staff: true,
        description:
            "Get details for a single rubric by course and rubric ID. " +
            "include can be one of `assessments`, `graded_assessments`, `peer_assessments`. " +
            "style can be `full` or `comments_only`.",
        inputSchema: z.object({
            course_id: canvasId,
            rubric_id: canvasId,
            include: z.enum(["assessments", "graded_assessments", "peer_assessments"]).optional(),
            style: z.enum(["full", "comments_only"]).optional(),
        }),
        handler: async (args, { canvas }) => {
            const rubric = await canvas.get(
                `/api/v1/courses/${args.course_id}/rubrics/${args.rubric_id}`,
                {
                    include: args.include,
                    style: args.style,
                },
            );
            return jsonResult(rubric);
        },
    },
    {
        name: "canvas_get_rubric_statistics",
        replacedBy: "canvas_get_rubric",
        description:
            "Fetch a rubric with all assessments included and return the raw data for " +
            "client-side statistics (point distributions per criterion).",
        inputSchema: z.object({
            course_id: canvasId,
            rubric_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const rubric = await canvas.get(
                `/api/v1/courses/${args.course_id}/rubrics/${args.rubric_id}`,
                { include: "assessments", style: "full" },
            );
            return jsonResult(rubric);
        },
    },
    {
        name: "canvas_get_my_rubric_assessment",
        replacedBy: "canvas_get_my_submission",
        description:
            "Get the authenticated student's rubric assessment for an assignment submission.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const submission = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/self`,
                { include: ["rubric_assessment"] },
            );
            return jsonResult(submission);
        },
    },

    {
        name: "canvas_create_rubric",
        writes: "teaching",
        checkWith: "canvas_list_rubrics",
        staff: true,
        description:
            "Create a rubric in a course. Requires educator permissions. " +
            "Each criterion needs at least one rating, and Canvas derives its points from the ratings.",
        inputSchema: z.object({
            course_id: canvasId,
            title: z.string(),
            free_form_criterion_comments: z.boolean().optional(),
            criteria: z.array(rubricCriterion).optional(),
        }),
        handler: async (args, { canvas }) => {
            const { course_id, criteria, free_form_criterion_comments, ...fields } = args;
            const rubric = await canvas.post(`/api/v1/courses/${course_id}/rubrics`, {
                rubric: {
                    ...fields,
                    ...freeFormComments(free_form_criterion_comments),
                    ...(criteria ? {
                        criteria: indexedHash(
                            criteria.map((c: z.infer<typeof rubricCriterion>) => ({ ...c, ratings: indexedHash(c.ratings) })),
                        ),
                    } : {}),
                },
            });
            return jsonResult(rubric);
        },
    },
    {
        name: "canvas_update_rubric",
        writes: "teaching",
        checkWith: "canvas_get_rubric",
        staff: true,
        annotations: { destructiveHint: true },
        description:
            "Replace a rubric's title and comment setting. Canvas rebuilds the whole rubric from the request, " +
            "so this also removes every criterion and resets points to 0. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            rubric_id: canvasId,
            title: z.string().optional(),
            free_form_criterion_comments: z.boolean().optional(),
        }),
        handler: async (args, { canvas }) => {
            const { course_id, rubric_id, free_form_criterion_comments, ...fields } = args;
            const rubric = await canvas.put(
                `/api/v1/courses/${course_id}/rubrics/${rubric_id}`,
                { rubric: { ...fields, ...freeFormComments(free_form_criterion_comments) } },
            );
            return jsonResult(rubric);
        },
    },
    {
        name: "canvas_delete_rubric",
        writes: "teaching",
        checkWith: "canvas_list_rubrics",
        staff: true,
        description: "Delete a rubric from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            rubric_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/rubrics/${args.rubric_id}`,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_associate_rubric",
        writes: "teaching",
        checkWith: "canvas_list_rubrics with include=[\"associations\"]",
        staff: true,
        description: "Associate a rubric with an assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            rubric_id: canvasId,
            association_id: canvasId,
            association_type: z.enum(["Assignment", "Course", "Account"]),
            purpose: z.enum(["grading", "bookmark"]).optional(),
        }),
        handler: async (args, { canvas }) => {
            const { course_id, ...fields } = args;
            const association = await canvas.post(
                `/api/v1/courses/${course_id}/rubric_associations`,
                { rubric_association: fields },
            );
            return jsonResult(association);
        },
    },
    {
        name: "canvas_grade_with_rubric",
        writes: "teaching",
        checkWith: "canvas_list_my_submissions with student_ids and include=[\"rubric_assessment\"]",
        staff: true,
        description: "Grade a student submission using a rubric. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            user_id: canvasId,
            rubric_assessment: z.record(z.string(), z.object({
                points: z.number().optional(),
                comments: z.string().optional(),
            })),
        }),
        handler: async (args, { canvas }) => {
            const { course_id, assignment_id, user_id, rubric_assessment } = args;
            const result = await canvas.put(
                `/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/${user_id}`,
                { rubric_assessment },
            );
            return jsonResult(result);
        },
    },
);
