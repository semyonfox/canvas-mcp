import { z } from "zod";

// Canvas casts unparseable dates to nil rather than rejecting them, so a typo
// can clear a due date or post an announcement now. Local times are read in
// the user's Canvas time zone
export const canvasDateTime = z
    .union([z.iso.datetime({ offset: true, local: true }), z.iso.date()])
    .describe("ISO 8601 date or date-time, e.g. 2026-12-25T23:59:00Z");

export const canvasDate = z.iso.date().describe("ISO 8601 date, e.g. 2026-12-25");
