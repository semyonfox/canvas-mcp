import { z } from "zod";

const idDescription = 'Canvas ID as decimal text, e.g. "9223372036854775807". Preserve every digit.';

// advertise text while keeping safe numeric callers compatible at runtime
function normaliseNumericId(value: unknown, ctx: z.RefinementCtx): unknown {
    if (typeof value !== "number") return value;
    if (!Number.isSafeInteger(value)) {
        ctx.addIssue({
            code: "custom",
            message: "Canvas ID numbers must be safe integers. Resend the original ID as a quoted decimal string, not the rounded number.",
        });
        return z.NEVER;
    }
    return String(value);
}

export const idString = z.preprocess(normaliseNumericId, z.string()).describe(idDescription);

export const canvasId = z.preprocess(
    normaliseNumericId,
    z.string().regex(/^[1-9]\d*$/, "Canvas IDs must be positive decimal strings"),
).describe(idDescription);

export const canvasUserId = z.union([z.literal("self"), canvasId]);

export const canvasRecipient = idString.describe("Recipient ID as text, or a Canvas recipient selector such as user_42 or course_42.");
