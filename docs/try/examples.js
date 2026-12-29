"use strict";

const examples = (() => {
    const botany = "9007199254740993";
    const design = "9007199254740994";
    const astronomy = "9007199254740995";
    const courses = [
        { id: botany, name: "Field Botany", course_code: "BOT101" },
        { id: design, name: "Graphic Design", course_code: "DES103" },
        { id: astronomy, name: "Astronomy", course_code: "AST104" },
    ];
    const past = [{ id: "801", name: "Drawing", course_code: "ART101" }];
    const art = new Map([[botany, "botany"], [design, "design"], [astronomy, "astro"], ["801", "design"]]);
    const now = Date.parse("2026-10-19T09:00:00Z");
    const day = 86_400_000;

    function activity(id, courseId, title, due, status = "not_submitted") {
        return {
            key: "assignment:" + id,
            course_id: courseId,
            course: courses.find(course => course.id === courseId).name,
            type: "assignment",
            title,
            assignment_id: id,
            due_at: due,
            points_possible: null,
            status,
            has_feedback: false,
            marked_complete: false,
        };
    }

    const activities = [
        activity("3101", botany, "Field trip consent form", "2026-10-06T15:00:00Z", "missing"),
        activity("3102", astronomy, "Telescope loan form", "2026-10-16T12:00:00Z", "submitted"),
        activity("3103", design, "Print studio induction", "2026-10-20T16:00:00Z"),
        activity("3104", astronomy, "Observatory sign-up", "2026-10-23T18:30:00Z"),
        activity("3105", botany, "Seed library sign-up", "2026-10-29T10:00:00Z"),
        activity("3106", design, "Workshop preferences", "2026-11-09T14:00:00Z"),
    ];

    function coursework({ status, days_ahead, days_back, course_ids }) {
        const start = new Date(now - days_back * day).toISOString();
        const end = new Date(now + days_ahead * day).toISOString();
        const items = activities.filter(item => {
            if (course_ids && !course_ids.includes(item.course_id)) return false;
            if (status === "todo" && item.status === "submitted") return false;
            const due = Date.parse(item.due_at);
            return item.status === "missing" || (due >= Date.parse(start) && due <= Date.parse(end));
        });
        const counts = {};
        for (const { status } of items) counts[status] = (counts[status] ?? 0) + 1;
        return { window: { start, end }, counts, items };
    }

    function section(id, name, titles) {
        const items = titles.map((title, index) => ({
            id: id + (index + 1),
            module_id: id,
            position: index + 1,
            title,
            type: "Page",
        }));
        return { id, name, items_count: items.length, items };
    }

    const modules = new Map([
        [botany, [
            section("51", "Reading a landscape", ["Habitats near campus", "Field notebook guide"]),
            section("52", "Plants in autumn", ["Seed identification", "Herbarium opening hours"]),
        ]],
        [design, [
            section("61", "Type and layout", ["Specimen library", "Grid examples"]),
            section("62", "In the print room", ["Paper sizes", "Studio opening hours"]),
        ]],
        [astronomy, [
            section("71", "Finding north", ["Reading a star chart", "Autumn constellations"]),
            section("72", "The observatory", ["Visitor information", "Borrowing a telescope"]),
        ]],
    ]);

    function preview(name, args) {
        switch (name) {
            case "canvas_list_my_coursework":
                return coursework(args);
            case "canvas_list_courses":
                return args.enrollment_state === "active" ? courses : past;
            case "canvas_list_modules":
                return modules.get(args.course_id).map(({ items, ...rest }) =>
                    args.include?.includes("items") ? { ...rest, items } : rest);
        }
    }

    return { courses, art, preview };
})();
