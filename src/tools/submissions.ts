import { z } from "zod";
import { canvasId } from "./canvas-id.js";
import type { ToolDef } from "./types.js";
import { jsonResult, textResult } from "./types.js";
import {
    attemptStatus,
    field,
    isBoolean,
    isNumber,
    isString,
    matchAttachments,
    preflightSubmission,
    writeAfterUploadFailed,
} from "./submission-files.js";
import { hasUploadSource, readUploadSource, uploadSourceFields } from "./upload-source.js";

export type { AttemptStatus } from "./submission-files.js";
export { attemptStatus, matchAttachments };

const canvasUserId = z.union([z.literal("self"), canvasId]);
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

const PEER_REVIEW_PLANNER_TYPES = new Set(["assessment_request", "peer_review_sub_assignment"]);

export interface SubmissionSummary {
    id: string | undefined;
    assignment_id: string | undefined;
    workflow_state: string | undefined;
    submission_type: string | undefined;
    submitted_at: string | null | undefined;
    attempt: number | null | undefined;
    late: boolean | undefined;
    missing: boolean | undefined;
    seconds_late: number | undefined;
    attachments: SubmissionAttachment[];
}

export interface SubmissionAttachment {
    id: string;
    display_name?: string;
    filename?: string;
    size?: number;
    content_type?: string;
}

const isIdLike = (value: unknown): value is string | number => isString(value) || isNumber(value);

/** compact submission state without preview or download URLs, which carry verifiers */
export function summariseSubmission(submission: Record<string, unknown> | null): SubmissionSummary {
    const record = submission ?? {};
    const id = field(record, "id", isIdLike);
    const assignmentId = field(record, "assignment_id", isIdLike);
    const attachments = Array.isArray(record.attachments) ? record.attachments : [];
    return {
        id: id === undefined ? undefined : String(id),
        assignment_id: assignmentId === undefined ? undefined : String(assignmentId),
        workflow_state: field(record, "workflow_state", isString),
        submission_type: field(record, "submission_type", isString),
        submitted_at: record.submitted_at === null ? null : field(record, "submitted_at", isString),
        attempt: record.attempt === null ? null : field(record, "attempt", isNumber),
        late: field(record, "late", isBoolean),
        missing: field(record, "missing", isBoolean),
        seconds_late: field(record, "seconds_late", isNumber),
        attachments: attachments.flatMap((raw: unknown) => {
            if (!raw || typeof raw !== "object") return [];
            const file = raw as Record<string, unknown>;
            const fileId = field(file, "id", isIdLike);
            if (fileId === undefined) return [];
            const displayName = field(file, "display_name", isString);
            const filename = field(file, "filename", isString);
            const size = field(file, "size", isNumber);
            const contentType = field(file, "content-type", isString);
            return [{
                id: String(fileId),
                ...(displayName !== undefined ? { display_name: displayName } : {}),
                ...(filename !== undefined ? { filename } : {}),
                ...(size !== undefined ? { size } : {}),
                ...(contentType !== undefined ? { content_type: contentType } : {}),
            }];
        }),
    };
}

export const submissionTools: ToolDef[] = [
    {
        name: "canvas_get_my_submission",
        description:
            "Get the authenticated student's own submission for a specific assignment. Supports include[] for submission_comments, rubric_assessment, and submission_history.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            include: z.array(submissionInclude).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submission = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/self`,
                {
                    ...(args.include ? { include: args.include } : {}),
                },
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
            workflow_state: z.enum(["submitted", "unsubmitted", "graded", "pending_review"]).optional(),
            include: z.array(submissionInclude).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submissions = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/students/submissions`,
                {
                    per_page: 100,
                    ...(args.student_ids ? { student_ids: args.student_ids } : {}),
                    ...(args.workflow_state ? { workflow_state: args.workflow_state } : {}),
                    ...(args.include ? { include: args.include } : {}),
                },
            );
            return jsonResult(submissions);
        },
    },
    {
        name: "canvas_get_submission_comments",
        description:
            "Get submission comments for a specific assignment submission. Defaults to the authenticated student's own submission (user_id=self).",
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
                end_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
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
                    ...(args.include ? { include: args.include } : {}),
                },
            );
            return jsonResult(reviews);
        },
    },

    {
        name: "canvas_submit_assignment",
        description:
            "Submit the authenticated student's work for an assignment. online_text_entry takes body, online_url takes url. " +
            "online_upload takes file_ids from earlier uploads (canvas_upload_file target=submission), one file to upload in " +
            "the same call, or both for a multi-file submission. A file comes from file_path (read on the MCP server host, " +
            "only inside CANVAS_UPLOAD_ROOTS) or content_base64 with filename (sent by the client). " +
            "Submitting again is a resubmission: Canvas records a new attempt that replaces the current one for grading and " +
            "keeps earlier attempts in the submission history. There is no way to edit or delete a submitted file, so " +
            "replacing a file means resubmitting. The submission type, lock state and attempts left are checked first, and " +
            "allowed extensions for a file uploaded in the same call. The result reports workflow_state, submitted_at, late, attempt and attached files. " +
            "media_recording is not supported.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            submission_type: z.enum(["online_text_entry", "online_url", "online_upload", "media_recording"]),
            body: z.string().optional(),
            url: z.string().optional(),
            file_ids: z.array(canvasId).min(1).optional(),
            ...uploadSourceFields,
            comment: z.string().optional().describe("Optional comment posted with the submission."),
        }).refine(
            (args) => args.submission_type === "online_upload" || (args.file_ids === undefined && !hasUploadSource(args)),
            "file_ids, file_path and content_base64 only apply to submission_type online_upload.",
        ),
        handler: async (args, { canvas, uploadRoots }) => {
            if (args.submission_type === "media_recording") {
                return {
                    ...textResult(
                        "media_recording submissions need a Kaltura upload (GET /api/v1/services/kaltura_session, " +
                        "upload to Kaltura, then submit media_comment_id), which this server does not implement.",
                    ),
                    isError: true,
                };
            }
            const base = `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`;
            const comment = args.comment !== undefined ? { comment: { text_comment: args.comment } } : {};

            if (args.submission_type !== "online_upload") {
                const before = await preflightSubmission(canvas, base, args.submission_type, []);
                const result = await canvas.post<Record<string, unknown>>(`${base}/submissions`, {
                    submission: {
                        submission_type: args.submission_type,
                        ...(args.body !== undefined ? { body: args.body } : {}),
                        ...(args.url !== undefined ? { url: args.url } : {}),
                    },
                    ...comment,
                });
                return jsonResult({ ...summariseSubmission(result), previous_attempt: before.used });
            }

            if (args.file_ids === undefined && !hasUploadSource(args)) {
                throw new Error("online_upload needs file_ids, file_path or content_base64.");
            }

            const file = hasUploadSource(args) ? await readUploadSource(args, uploadRoots ?? []) : undefined;
            const before = await preflightSubmission(canvas, base, "online_upload", file ? [file.name] : []);
            // Canvas attaches a file once, so a repeated id would otherwise be reported missing
            const fileIds: string[] = [...new Set<string>(args.file_ids ?? [])];
            const knownFiles = new Map<string, { filename?: string; size?: number }>();
            let uploadedId: string | undefined;
            if (file) {
                const uploaded = await canvas.uploadFile(`${base}/submissions/self/files`, file);
                uploadedId = uploaded.id;
                fileIds.push(uploaded.id);
                knownFiles.set(uploaded.id, uploaded);
            }

            let submission: Record<string, unknown> | null;
            try {
                submission = await canvas.post<Record<string, unknown>>(`${base}/submissions`, {
                    submission: { submission_type: "online_upload", file_ids: fileIds },
                    ...comment,
                });
            } catch (error) {
                if (uploadedId === undefined) throw error;
                return writeAfterUploadFailed(uploadedId, "submission", error);
            }
            // the create response normally lists attachments; re-read once if it does not
            if (!Array.isArray(submission?.attachments)) {
                const accepted = { ...summariseSubmission(submission), previous_attempt: before.used };
                try {
                    submission = await canvas.get<Record<string, unknown>>(`${base}/submissions/self`);
                } catch (error) {
                    const reason = error instanceof Error ? error.message : "the submission could not be read";
                    return {
                        ...jsonResult({
                            error: `Canvas accepted the submission but reading it back failed (${reason}). Do not submit again unless you mean to use another attempt.`,
                            submission: accepted,
                        }),
                        isError: true,
                    };
                }
            }
            const summary = { ...summariseSubmission(submission), previous_attempt: before.used };
            let matched: Awaited<ReturnType<typeof matchAttachments>>;
            try {
                matched = await matchAttachments(canvas, fileIds, summary.attachments, knownFiles);
            } catch (error) {
                const reason = error instanceof Error ? error.message : "the attachments could not be checked";
                return {
                    ...jsonResult({
                        error: `Canvas accepted the submission but checking its attachments failed (${reason}). Do not submit again unless you mean to use another attempt.`,
                        submission: summary,
                    }),
                    isError: true,
                };
            }
            const { missing, copied } = matched;
            const copiedNote = Object.keys(copied).length > 0
                ? { copied_file_ids: copied, copied_note: "Canvas attached a copy of these files under new ids, as it does for files already used in a submission." }
                : {};
            if (missing.length > 0) {
                return {
                    ...jsonResult({
                        error: `Canvas accepted the submission but file(s) ${missing.join(", ")} are not attached to it. Check the submission in Canvas.`,
                        submission: summary,
                        ...copiedNote,
                    }),
                    isError: true,
                };
            }
            return jsonResult({ ...summary, ...copiedNote });
        },
    },
    {
        name: "canvas_post_submission_comment",
        description:
            "Comment on a submission, optionally with files. user_id defaults to self, so a student can comment on their " +
            "own submission; other user_ids need grading permission. Attach files with file_ids (from canvas_upload_file " +
            "target=submission_comment) or one file to upload in the same call via file_path or content_base64 + filename. " +
            "attempt ties the comment to a specific submission attempt.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            user_id: canvasUserId.optional(),
            comment: z.string(),
            attempt: z.number().int().positive().optional(),
            group_comment: z.boolean().optional(),
            file_ids: z.array(canvasId).optional(),
            ...uploadSourceFields,
        }).refine(
            // Canvas skips a blank comment and still returns 200
            (args) => args.comment.trim() !== "" || (args.file_ids ?? []).length > 0 || hasUploadSource(args),
            "comment must not be empty unless files are attached.",
        ),
        handler: async (args, { canvas, uploadRoots }) => {
            const userId = args.user_id ?? "self";
            const submissionPath = `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/${userId}`;
            const fileIds: string[] = [...(args.file_ids ?? [])];
            let uploadedId: string | undefined;
            if (hasUploadSource(args)) {
                const file = await readUploadSource(args, uploadRoots ?? []);
                const uploaded = await canvas.uploadFile(`${submissionPath}/comments/files`, file);
                uploadedId = uploaded.id;
                fileIds.push(uploaded.id);
            }
            try {
                const result = await canvas.put(submissionPath, {
                    comment: {
                        text_comment: args.comment,
                        ...(args.attempt !== undefined ? { attempt: args.attempt } : {}),
                        ...(args.group_comment !== undefined ? { group_comment: args.group_comment } : {}),
                        ...(fileIds.length > 0 ? { file_ids: fileIds } : {}),
                    },
                });
                return jsonResult(result);
            } catch (error) {
                if (uploadedId === undefined) throw error;
                return writeAfterUploadFailed(uploadedId, "comment", error);
            }
        },
    },
    {
        name: "canvas_grade_submission",
        description: "Grade a student's submission for an assignment. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasId,
            assignment_id: canvasId,
            user_id: canvasId,
            posted_grade: z.string().optional(),
            excuse: z.boolean().optional(),
        }).refine(
            (args) => args.posted_grade !== undefined || args.excuse !== undefined,
            "Provide posted_grade or excuse.",
        ),
        handler: async (args, { canvas }) => {
            const result = await canvas.put(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/${args.user_id}`,
                {
                    submission: {
                        ...(args.posted_grade !== undefined ? { posted_grade: args.posted_grade } : {}),
                        ...(args.excuse !== undefined ? { excuse: args.excuse } : {}),
                    },
                },
            );
            return jsonResult(result);
        },
    },
    {
        name: "canvas_bulk_grade_submissions",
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
        description:
            "List submissions for a section across assignments. student_ids defaults to all students in the section; " +
            "pass specific ids to narrow it. Requires educator permissions.",
        inputSchema: z.object({
            section_id: canvasId,
            student_ids: z.array(submissionStudentId).min(1).optional(),
            assignment_ids: z.array(canvasId).optional(),
            workflow_state: z.enum(["submitted", "unsubmitted", "graded", "pending_review"]).optional(),
            include: z.array(submissionInclude).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submissions = await canvas.collectPaginated(
                `/api/v1/sections/${args.section_id}/students/submissions`,
                {
                    per_page: 100,
                    // without student_ids Canvas returns only the caller's own submissions
                    student_ids: args.student_ids ?? ["all"],
                    ...(args.assignment_ids ? { assignment_ids: args.assignment_ids } : {}),
                    ...(args.workflow_state ? { workflow_state: args.workflow_state } : {}),
                    ...(args.include ? { include: args.include } : {}),
                },
            );
            return jsonResult(submissions);
        },
    },
];
