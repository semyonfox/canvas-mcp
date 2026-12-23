function field<T>(record: Record<string, unknown>, key: string, guard: (value: unknown) => value is T): T | undefined {
    const value = record[key];
    return guard(value) ? value : undefined;
}

export const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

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

interface SubmissionSummary {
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
