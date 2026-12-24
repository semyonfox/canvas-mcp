import { afterEach, describe, expect, it, vi } from "vitest";
import { recentChangeTools } from "../../src/tools/recent-changes.js";
import { API, fakeNetwork, json, on, run } from "../fixtures/uploads.js";

const stream = `${API}/users/self/activity_stream?per_page=100`;
const since = "2026-10-19T00:00:00Z";
const deadline = {
    type: "Message",
    notification_category: "Due Date",
    title: "Fecha de entrega modificada",
    course_id: 5,
    created_at: "2026-10-10T12:00:00Z",
    updated_at: "2026-10-21T11:00:00+01:00",
    message: "<p>Ahora: <b>viernes</b> &amp; sábado.</p><script>hidden</script>",
    html_url: "/courses/5/assignments/7",
};

describe("canvas_list_recent_changes", () => {
    afterEach(() => vi.useRealTimers());

    it("finds a moved deadline after an older page and includes the exact start instant", async () => {
        const { canvas } = fakeNetwork([
            on("GET", stream, () => json(200, [
                { ...deadline, updated_at: "2026-10-18T23:59:59.999Z" },
            ], { link: `<${stream}&page=2>; rel="next"` })),
            on("GET", `${stream}&page=2`, () => json(200, [
                { type: "NewActivity", created_at: since, title: "Update" },
                deadline,
            ])),
        ]);

        const result = await run(recentChangeTools, "canvas_list_recent_changes", { since }, canvas);
        expect(result.structuredContent).toEqual({
            since,
            counts: { deadline: 1, other: 1 },
            items: [
                {
                    kind: "deadline", title: deadline.title, course_id: "5", at: deadline.updated_at,
                    summary: "Ahora: viernes & sábado.", url: deadline.html_url,
                },
                { kind: "other", title: "Update", course_id: null, at: since, summary: "", url: null },
            ],
        });
    });

    it("filters by course and kind before counting, even when message subjects match", async () => {
        const { canvas } = fakeNetwork([
            on("GET", stream, () => json(200, [
                deadline,
                { ...deadline, notification_category: "Grading", course_id: 8 },
                { ...deadline, notification_category: "Grading" },
                { ...deadline, notification_category: "Unknown" },
                { type: "Announcement", course_id: 5, created_at: since, message: "x".repeat(400) },
            ])),
        ]);

        const result = await run(recentChangeTools, "canvas_list_recent_changes", {
            since: "2026-10-19", course_ids: [5], kinds: ["grade", "announcement", "other"],
        }, canvas);
        expect(result.structuredContent).toMatchObject({
            counts: { grade: 1, announcement: 1, other: 1 },
            items: [
                { kind: "grade", course_id: "5" },
                { kind: "other", course_id: "5" },
                { kind: "announcement", summary: "x".repeat(300) },
            ],
        });
    });

    it("defaults to the last seven days", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-26T14:00:00Z"));
        const { canvas } = fakeNetwork([
            on("GET", stream, () => json(200, [deadline, { type: "Conversation", created_at: since }])),
        ]);

        const result = await run(recentChangeTools, "canvas_list_recent_changes", {}, canvas);
        expect(result.structuredContent).toMatchObject({
            since: "2026-10-19T14:00:00.000Z",
            counts: { deadline: 1 },
            items: [{ kind: "deadline" }],
        });
    });
});
