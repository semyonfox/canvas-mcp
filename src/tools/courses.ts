import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonResult } from "./types.js";

export const courseTools = defineTools(
    {
        name: "canvas_list_courses",
        description:
            "List the authenticated user's courses. Canonical endpoint for 'my courses' / 'my classes'. Filter by enrollment_state (active|invited_or_pending|completed). Use include to pull extras like term, teachers, total_students, or current_grading_period_scores.",
        inputSchema: z.object({
            enrollment_state: z.enum(["active", "invited_or_pending", "completed"]).optional(),
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const courses = await canvas.collectPaginated("/api/v1/courses", {
                per_page: 100,
                enrollment_state: args.enrollment_state,
                include: args.include,
            });
            return jsonResult(courses);
        },
    },
    {
        name: "canvas_get_course",
        description: "Get one course by ID. The syllabus comes only with include=[\"syllabus_body\"], and teachers, term and total_scores are other useful includes.",
        inputSchema: z.object({
            course_id: canvasId,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const course = await canvas.get(`/api/v1/courses/${args.course_id}`, { include: args.include });
            return jsonResult(course);
        },
    },
    {
        name: "canvas_list_sections",
        description: "List sections for a course.",
        inputSchema: z.object({
            course_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const sections = await canvas.collectPaginated(`/api/v1/courses/${args.course_id}/sections`, {
                per_page: 100,
            });
            return jsonResult(sections);
        },
    },

    {
        name: "canvas_create_course",
        writes: "teaching",
        staff: true,
        description: "Create a new course in an account. Requires admin permissions.",
        inputSchema: z.object({
            account_id: canvasId,
            name: z.string(),
            course_code: z.string().optional(),
        }),
        handler: async (args, { canvas }) => {
            const { account_id, ...course } = args;
            const created = await canvas.post(`/api/v1/accounts/${account_id}/courses`, { course });
            return jsonResult(created);
        },
    },
);
