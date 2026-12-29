import { z } from "zod";
import { canvasId, canvasUserId } from "./canvas-id.js";
import { CHECK_WITH, matchAttachments, preflightSubmission, writeAfterUploadFailed } from "./submission-files.js";
import { summariseSubmission } from "./submission-state.js";
import { defineTools, jsonErrorResult, jsonResult, textResult } from "./types.js";
import { hasUploadSource, readUploadSource, uploadSourceFields } from "./upload-source.js";

export const submitTools = defineTools(
    {
        name: "canvas_submit_assignment",
        writes: "coursework",
        checkWith: CHECK_WITH.submission,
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
                        body: args.body,
                        url: args.url,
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
                    return jsonErrorResult({
                        error: `Canvas accepted the submission but reading it back failed (${reason}). Do not submit again unless you mean to use another attempt.`,
                        submission: accepted,
                    });
                }
            }
            const summary = { ...summariseSubmission(submission), previous_attempt: before.used };
            let matched: Awaited<ReturnType<typeof matchAttachments>>;
            try {
                matched = await matchAttachments(canvas, fileIds, summary.attachments, knownFiles);
            } catch (error) {
                const reason = error instanceof Error ? error.message : "the attachments could not be checked";
                return jsonErrorResult({
                    error: `Canvas accepted the submission but checking its attachments failed (${reason}). Do not submit again unless you mean to use another attempt.`,
                    submission: summary,
                });
            }
            const { missing, copied } = matched;
            const copiedNote = Object.keys(copied).length > 0
                ? { copied_file_ids: copied, copied_note: "Canvas attached a copy of these files under new ids, as it does for files already used in a submission." }
                : {};
            if (missing.length > 0) {
                return jsonErrorResult({
                    error: `Canvas accepted the submission but file(s) ${missing.join(", ")} are not attached to it. Check the submission in Canvas.`,
                    submission: summary,
                    ...copiedNote,
                });
            }
            return jsonResult({ ...summary, ...copiedNote });
        },
    },
    {
        name: "canvas_post_submission_comment",
        writes: "coursework",
        checkWith: CHECK_WITH.comment,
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
                        attempt: args.attempt,
                        group_comment: args.group_comment,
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
);
