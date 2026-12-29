import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import { myQuizTools } from "./my-quizzes.js";
import { defineTools, jsonResult } from "./types.js";

const allowedAttempts = z
    .number()
    .int()
    .refine((n) => n === -1 || n >= 1, "use -1 for unlimited or a positive count")
    .describe("Number of attempts allowed, -1 for unlimited");

const quizSettings = {
    quiz_type: z.enum(["practice_quiz", "assignment", "graded_survey", "survey"]).optional(),
    time_limit: z.number().int().positive().optional(),
    allowed_attempts: allowedAttempts.optional(),
    published: z.boolean().optional(),
};

const questionType = z.enum([
    "calculated_question",
    "essay_question",
    "file_upload_question",
    "fill_in_multiple_blanks_question",
    "matching_question",
    "multiple_answers_question",
    "multiple_choice_question",
    "multiple_dropdowns_question",
    "numerical_question",
    "short_answer_question",
    "text_only_question",
    "true_false_question",
]);

const courseQuizTools = defineTools(
    {
        name: "canvas_list_quizzes",
        description: "List quizzes for a course. Optionally filter by search_term. Fails where the course hides its Quizzes tab, so then use canvas_list_modules with include=[\"items\"], which usually links to them.",
        inputSchema: z.object({
            course_id: canvasId,
            search_term: z.string().optional(),
        }),
        handler: async (args, { canvas }) => {
            const quizzes = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/quizzes`,
                {
                    per_page: 100,
                    search_term: args.search_term || undefined,
                },
            );
            return jsonResult(quizzes);
        },
    },
    {
        name: "canvas_get_quiz",
        description: "Get details for a single quiz by course and quiz ID.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const quiz = await canvas.get(
                `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}`,
                {},
            );
            return jsonResult(quiz);
        },
    },
    {
        name: "canvas_list_my_quiz_submissions",
        title: "Canvas: List Quiz Submissions",
        description:
            "List quiz submissions visible to the authenticated user. Students receive only their own submissions; users who can manage grades may receive submissions from multiple users.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const path = `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/submissions`;
            return jsonResult(await canvas.collectPaginated(path, { per_page: 100 }, "quiz_submissions"));
        },
    },
);

const quizAndQuestionTools = defineTools(
    {
        name: "canvas_get_my_quiz_submission",
        description:
            "Get the authenticated user's current quiz submission, including score and attempt data when available.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
            include: z.array(z.enum(["submission", "quiz", "user"])).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submission = await canvas.get(
                `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/submission`,
                { include: args.include },
            );
            return jsonResult(submission);
        },
    },

    {
        name: "canvas_create_quiz",
        writes: "teaching",
        checkWith: "canvas_list_quizzes",
        staff: true,
        description: "Create a quiz in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            title: z.string(),
            ...quizSettings,
        }),
        handler: async (args, { canvas }) => {
            const { course_id, ...quiz } = args;
            const created = await canvas.post(`/api/v1/courses/${course_id}/quizzes`, { quiz });
            return jsonResult(created);
        },
    },
    {
        name: "canvas_update_quiz",
        writes: "teaching",
        checkWith: "canvas_get_quiz",
        staff: true,
        description: "Update a quiz in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
            title: z.string().optional(),
            ...quizSettings,
        }),
        handler: async (args, { canvas }) => {
            const { course_id, quiz_id, ...quiz } = args;
            const updated = await canvas.put(`/api/v1/courses/${course_id}/quizzes/${quiz_id}`, { quiz });
            return jsonResult(updated);
        },
    },
    {
        name: "canvas_delete_quiz",
        writes: "teaching",
        checkWith: "canvas_list_quizzes",
        staff: true,
        description: "Delete a quiz from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}`,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_list_quiz_questions",
        staff: true,
        description: "List questions for a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const questions = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/questions`,
                { per_page: 100 },
            );
            return jsonResult(questions);
        },
    },
    {
        name: "canvas_create_quiz_question",
        writes: "teaching",
        checkWith: "canvas_list_quiz_questions",
        staff: true,
        description: "Create a question in a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
            question_name: z.string().optional(),
            question_text: z.string(),
            question_type: questionType,
            points_possible: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const { course_id, quiz_id, question_name, question_text, question_type, points_possible } = args;
            const question = await canvas.post(
                `/api/v1/courses/${course_id}/quizzes/${quiz_id}/questions`,
                {
                    question: {
                        question_text,
                        question_type,
                        ...(question_name !== undefined ? { question_name } : {}),
                        ...(points_possible !== undefined ? { points_possible } : {}),
                    },
                },
            );
            return jsonResult(question);
        },
    },
    {
        name: "canvas_update_quiz_question",
        writes: "teaching",
        checkWith: "canvas_list_quiz_questions",
        staff: true,
        description: "Update a question in a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
            question_id: canvasId,
            question_name: z.string().optional(),
            question_text: z.string().optional(),
            points_possible: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const { course_id, quiz_id, question_id, ...question } = args;
            const updated = await canvas.put(
                `/api/v1/courses/${course_id}/quizzes/${quiz_id}/questions/${question_id}`,
                { question },
            );
            return jsonResult(updated);
        },
    },
    {
        name: "canvas_delete_quiz_question",
        writes: "teaching",
        checkWith: "canvas_list_quiz_questions",
        staff: true,
        description: "Delete a question from a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
            question_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/questions/${args.question_id}`,
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_list_quiz_question_groups",
        description: "List question groups for a quiz.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const groups = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/groups`,
                { per_page: 100 },
                "quiz_groups",
            );
            return jsonResult(groups);
        },
    },
    {
        name: "canvas_start_quiz_attempt",
        writes: "coursework",
        checkWith: "canvas_get_my_quiz_submission",
        description:
            "Start a quiz attempt. Unless preview is true this uses up an attempt and starts any time limit. No tool answers or submits the quiz, so finish it in Canvas.",
        inputSchema: z.object({
            course_id: canvasId,
            quiz_id: canvasId,
            access_code: z.string().optional(),
            preview: z.boolean().optional(),
        }),
        handler: async (args, { canvas }) => {
            const options = {
                ...(args.access_code !== undefined ? { access_code: args.access_code } : {}),
                ...(args.preview !== undefined ? { preview: args.preview } : {}),
            };
            const submission = Object.keys(options).length > 0
                ? await canvas.post(`/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/submissions`, options)
                : await canvas.post(`/api/v1/courses/${args.course_id}/quizzes/${args.quiz_id}/submissions`);
            return jsonResult(submission);
        },
    },
);

// clients see tools in this order
export const quizTools = [...courseQuizTools, ...myQuizTools, ...quizAndQuestionTools];
