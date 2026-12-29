import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError, CHECK_CANVAS, failureText } from "../canvas/errors.js";
import { type AttemptStatus, attemptStatus, isString, type SubmissionAttachment } from "./submission-state.js";
import { jsonErrorResult, type ToolResult } from "./types.js";

const fileMetaSchema = z.looseObject({ filename: z.string().optional(), size: z.number().optional() });

// ADR-0002
// Canvas can assign copies new IDs and hides the original ID, so match copies by filename and size
export async function matchAttachments(
    canvas: CanvasClient,
    requestedIds: readonly string[],
    attachments: readonly SubmissionAttachment[],
    knownFiles: ReadonlyMap<string, { filename?: string; size?: number }> = new Map(),
): Promise<{ missing: string[]; copied: Record<string, string> }> {
    const unclaimed = attachments.filter((attached) => !requestedIds.includes(attached.id));
    const missing: string[] = [];
    const copied: Record<string, string> = {};
    for (const id of requestedIds) {
        if (attachments.some((attached) => attached.id === id)) continue;
        // a deleted or inaccessible file counts as missing, any other failure means the check itself failed
        const meta = knownFiles.get(id) ?? await canvas
            .get<unknown>(`/api/v1/files/${id}`)
            .then((body) => fileMetaSchema.safeParse(body).data)
            .catch((error: unknown) => {
                if (!(error instanceof CanvasError) || (error.status !== 404 && error.status !== 403)) throw error;
                return undefined;
            });
        const index = meta?.filename !== undefined && meta.size !== undefined
            ? unclaimed.findIndex((attached) => attached.filename === meta.filename && attached.size === meta.size)
            : -1;
        if (index === -1) {
            missing.push(id);
            continue;
        }
        const [copy] = unclaimed.splice(index, 1);
        if (copy) copied[id] = copy.id;
    }
    return { missing, copied };
}

function extensionOf(filename: string): string {
    return filename.includes(".") ? filename.slice(filename.lastIndexOf(".") + 1).toLowerCase() : "";
}

// check assignment restrictions before any write so a known rejection leaves no uploaded file behind
export async function preflightSubmission(
    canvas: CanvasClient,
    assignmentPath: string,
    submissionType: string,
    filenames: readonly string[],
): Promise<AttemptStatus> {
    const [assignment, submission] = await Promise.all([
        canvas.get<Record<string, unknown>>(assignmentPath),
        canvas.get<Record<string, unknown>>(`${assignmentPath}/submissions/self`),
    ]);
    const types = Array.isArray(assignment?.submission_types) ? assignment.submission_types : [];
    if (!types.includes(submissionType)) {
        throw new Error(
            `This assignment does not accept ${submissionType} (submission_types: ${types.join(", ") || "none"}).`,
        );
    }
    const attempts = attemptStatus(assignment, submission);
    if (attempts.blocked_reason) throw new Error(`Cannot submit: ${attempts.blocked_reason}`);

    const allowed = Array.isArray(assignment?.allowed_extensions)
        ? assignment.allowed_extensions.filter(isString).map((ext) => ext.toLowerCase().replace(/^\./, ""))
        : [];
    const rejected = filenames.find((name) => allowed.length > 0 && !allowed.includes(extensionOf(name)));
    if (rejected) throw new Error(`This assignment only accepts ${allowed.join(", ")} files; got "${rejected}".`);
    return attempts;
}

export const CHECK_WITH = {
    submission: "canvas_get_my_submission",
    comment: "canvas_get_submission_comments",
} as const;

// the upload already succeeded, so hand its id back instead of letting a retry upload it again
export function writeAfterUploadFailed(fileId: string, what: keyof typeof CHECK_WITH, error: unknown): ToolResult {
    // the advice on checking comes once, at the end
    const reason = failureText(error).replace(` ${CHECK_CANVAS}`, "");
    const maybeRecorded = !(error instanceof CanvasError) || error.status >= 500
        ? ` The ${what} may still have been recorded, so call ${CHECK_WITH[what]} to check before retrying.`
        : "";
    return jsonErrorResult({
        error: `File ${fileId} was uploaded but posting the ${what} failed (${reason}). ` +
            `Pass ${fileId} in file_ids instead of uploading it again.${maybeRecorded}`,
        uploaded_file_id: fileId,
    });
}
