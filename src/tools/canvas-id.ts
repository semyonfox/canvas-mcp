import { z } from "zod";

// Canvas IDs are 64-bit, so legacy numeric callers must supply exactly representable IDs
export const canvasId = z
    .union([
        z.string().regex(/^[1-9]\d*$/, "Canvas IDs must be positive decimal strings"),
        z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    ])
    .transform((value) => String(value));

export const canvasUserId = z.union([z.literal("self"), canvasId]);

export const idString = z.union([z.string(), z.number()]).transform(String);
