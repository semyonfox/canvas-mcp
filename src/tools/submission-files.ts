import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError } from "../canvas/errors.js";
import { redactSecrets } from "../redact.js";
import type { SubmissionAttachment } from "./submissions.js";
import type { ToolResult } from "./types.js";
import { jsonResult } from "./types.js";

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

export function field<T>(record: Record<string, unknown>, key: string, guard: (value: unknown) => value is T): T | undefined {
    const value = record[key];
    return guard(value) ? value : undefined;
}

export const isString = (value: unknown): value is string => typeof value === "string";
export const isNumber = (value: unknown): value is number => typeof value === "number";
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

export interface AttemptStatus {
    /** null when the assignment allows unlimited attempts */
    allowed: number | null;
    extra: number;
    used: number;
    remaining: number | null;
    redo_requested: boolean;
    graded_attempt_is_current: boolean | undefined;
    can_submit: boolean;
    blocked_reason: string | undefined;
}

export function attemptStatus(
    assignment: Record<string, unknown> | null,
    submission: Record<string, unknown> | null,
): AttemptStatus {
    const record = submission ?? {};
    const allowedRaw = field(assignment ?? {}, "allowed_attempts", isNumber);
    const allowed = allowedRaw === undefined || allowedRaw < 0 ? null : allowedRaw;
    const extra = field(record, "extra_attempts", isNumber) ?? 0;
    const used = field(record, "attempt", isNumber) ?? 0;
    const remaining = allowed === null ? null : Math.max(allowed + extra - used, 0);
    const redoRequested = record.redo_request === true;

    let blockedReason: string | undefined;
    if (assignment?.locked_for_user === true) {
        const explanation = field(assignment, "lock_explanation", isString);
        blockedReason = `The assignment is locked.${explanation ? ` ${explanation}` : ""}`;
    } else if (allowed !== null && remaining === 0 && !redoRequested) {
        // a redo request reopens the assignment, so leave that call to Canvas
        blockedReason = `All ${allowed + extra} allowed attempts are used.`;
    }
    return {
        allowed,
        extra,
        used,
        remaining,
        redo_requested: redoRequested,
        graded_attempt_is_current: field(record, "grade_matches_current_submission", isBoolean),
        can_submit: blockedReason === undefined,
        blocked_reason: blockedReason,
    };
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

// the upload already succeeded, so hand its id back instead of letting a retry upload it again
export function writeAfterUploadFailed(fileId: string, what: "submission" | "comment", error: unknown): ToolResult {
    const reason = redactSecrets(error instanceof Error ? error.message : String(error));
    const maybeRecorded = !(error instanceof CanvasError) || error.status >= 500
        ? ` The ${what} may still have been recorded, so check it in Canvas before retrying.`
        : "";
    return {
        ...jsonResult({
            error: `File ${fileId} was uploaded but posting the ${what} failed (${reason}). ` +
                `Pass ${fileId} in file_ids instead of uploading it again.${maybeRecorded}`,
            uploaded_file_id: fileId,
        }),
        isError: true,
    };
}
