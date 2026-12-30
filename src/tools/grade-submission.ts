import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import { jsonResult, type TypedTool } from "./types.js";

const gradeSubmissionInput = z.object({
    course_id: canvasId,
    assignment_id: canvasId,
    user_id: canvasId,
    posted_grade: z.string().optional(),
    excuse: z.boolean().optional(),
}).refine(
    (args) => args.posted_grade !== undefined || args.excuse !== undefined,
    "Provide posted_grade or excuse.",
);

// one operation is published as canvas_grade_submission and its older name canvas_submit_grade
export function gradeSubmissionTool(
    name: string,
    replacedBy?: string,
): TypedTool<z.infer<typeof gradeSubmissionInput>> {
    return {
        name,
        writes: "teaching",
        checkWith: "canvas_get_submission_comments",
        staff: true,
        ...(replacedBy ? { replacedBy } : {}),
        description: "Grade a student's submission for an assignment. Requires educator permissions.",
        inputSchema: gradeSubmissionInput,
        handler: async (args, { canvas }) => {
            const { course_id, assignment_id, user_id, ...submission } = args;
            const result = await canvas.put(
                `/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/${user_id}`,
                { submission },
            );
            return jsonResult(result);
        },
    };
}
