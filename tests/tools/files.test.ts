import { describe, it, expect, vi } from "vitest";
import { fileTools } from "../../src/tools/files.js";
import { CanvasError } from "../../src/canvas/errors.js";
import type { CanvasClient } from "../../src/canvas/client.js";

function findTool(name: string) {
    const tool = fileTools.find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    return tool;
}

function fakeCanvas(overrides: Partial<CanvasClient>): CanvasClient {
    return overrides as unknown as CanvasClient;
}

describe("file tools", () => {
    it("canvas_list_course_files calls collectPaginated for a course", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 1, display_name: "syllabus.pdf" }]);
        const tool = findTool("canvas_list_course_files");
        const result = await tool.handler(
            { course_id: 10 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/10/files",
            expect.objectContaining({ per_page: 100 }),
        );
        expect(result.content[0].text).toContain("syllabus.pdf");
    });

    describe("when Canvas refuses the course's file list", () => {
        const refused = new CanvasError(403, "Canvas GET failed: user not authorized");
        const link = (path: string, host = "https://canvas.test") => `<a href="${host}${path}">x</a>`;
        const answers: Record<string, unknown> = {
            "/tabs": [{ id: "home" }, { id: "modules" }],
            "/modules": [{ name: "Week 1", items: [
                { type: "File", content_id: "1" },
                { type: "Page", page_url: "notes" },
            ] }],
            "/assignments": [{ id: "50", name: "Lab", locked_for_user: true, description: link("/courses/10/files/3/download?wrap=1") }],
            "/discussion_topics": [{ id: "60", title: "News", message: link("/files/9", "https://elsewhere.test"), attachments: [{ id: "4" }] }],
            "": { syllabus_body: null },
            "/front_page": { url: "home" },
            "/pages/home": { url: "home", title: "Home", body: link("/courses/10/pages/notes") + link("/courses/99/pages/other") },
            "/pages/notes": { url: "notes", title: "Notes", body: link("/courses/10/files/2") },
            "/files/1": { id: "1", display_name: "slides.pdf", "content-type": "application/pdf" },
            "/files/2": { id: "2", display_name: "Notes 2.pdf", "content-type": "application/pdf" },
            "/files/3": { id: "3", display_name: "lab.docx", locked_for_user: true, unlock_at: "2027-01-10T09:00:00Z" },
        };
        const list = (args: object = {}, overrides: Record<string, unknown> = {}) => {
            const answer = async (path: string) => {
                const key = path.replace("/api/v1/courses/10", "").replace("/api/v1", "");
                const all = { ...answers, ...overrides };
                if (key in all) return all[key];
                throw key === "/files" ? refused : new CanvasError(404, `no ${key}`);
            };
            const canvas = fakeCanvas({ origin: "https://canvas.test", get: vi.fn(answer), collectPaginated: vi.fn(answer) } as Partial<CanvasClient>);
            return findTool("canvas_list_course_files").handler({ course_id: "10", ...args }, { canvas });
        };

        it("finds files through the course and says where, what is locked and what would not open", async () => {
            const { structuredContent: found } = await list();
            expect(found).toMatchObject({
                listing_refused: { status: 403, reason: expect.stringContaining("hides its Files tab") },
                files: [
                    { id: "3", unlock_at: "2027-01-10T09:00:00Z", found_in: [{ type: "assignment", id: "50", title: "Lab", locked: true }] },
                    { id: "2", found_in: [{ type: "page", id: "notes", title: "Notes" }] },
                    { id: "1", found_in: [{ type: "module", title: "Week 1" }] },
                ],
                files_refused: [{ file_id: "4", status: 404, found_in: [{ type: "announcement", id: "60" }] }],
                not_searched: [],
            });
        });

        it("applies the listing's own filters to what it finds", async () => {
            const { structuredContent: found } = await list({ search_term: "notes", content_types: ["application"] });
            expect(found).toMatchObject({ files: [{ id: "2" }] });
        });

        it("reports a place it could not search and still returns the rest", async () => {
            const { structuredContent: found } = await list({}, { "/assignments": "broken" });
            expect(found).toMatchObject({ files: [{ id: "2" }, { id: "1" }], not_searched: [{ where: "assignments" }] });
        });

        it("keeps Canvas's error when the course itself cannot be read", async () => {
            await expect(list({}, { "/tabs": null })).rejects.toBe(refused);
        });
    });

    it("canvas_list_course_files passes optional filters", async () => {
        const collect = vi.fn().mockResolvedValue([]);
        const tool = findTool("canvas_list_course_files");
        await tool.handler(
            { course_id: 10, search_term: "notes", content_types: ["application/pdf"], sort: "updated_at", order: "desc" },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/10/files",
            expect.objectContaining({
                per_page: 100,
                search_term: "notes",
                content_types: ["application/pdf"],
                sort: "updated_at",
                order: "desc",
            }),
        );
        expect(tool.inputSchema.safeParse({ course_id: 10, sort: "modified" }).success).toBe(false);
    });

    it("canvas_list_folders calls collectPaginated for a course", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 5, name: "Lecture Slides" }]);
        const tool = findTool("canvas_list_folders");
        const result = await tool.handler(
            { course_id: 10 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/10/folders",
            expect.objectContaining({ per_page: 100 }),
        );
        expect(result.content[0].text).toContain("Lecture Slides");
    });

    it("canvas_list_folder_files calls collectPaginated for a folder", async () => {
        const collect = vi.fn().mockResolvedValue([{ id: 20, display_name: "week1.pdf" }]);
        const tool = findTool("canvas_list_folder_files");
        const result = await tool.handler(
            { folder_id: 5 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/folders/5/files",
            expect.objectContaining({ per_page: 100 }),
        );
        expect(result.content[0].text).toContain("week1.pdf");
    });

    it("canvas_get_file calls get for a single file", async () => {
        const get = vi.fn().mockResolvedValue({ id: 42, display_name: "notes.docx", url: "https://example.com/notes.docx" });
        const tool = findTool("canvas_get_file");
        const result = await tool.handler(
            { file_id: 42 },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith(
            "/api/v1/files/42",
            {},
        );
        expect(result.content[0].text).toContain("notes.docx");
    });

    it("canvas_get_file passes optional include", async () => {
        const get = vi.fn().mockResolvedValue({ id: 42, display_name: "notes.docx" });
        const tool = findTool("canvas_get_file");
        await tool.handler(
            { file_id: 42, include: ["user", "usage_rights"] },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith(
            "/api/v1/files/42",
            { include: ["user", "usage_rights"] },
        );
    });

    it("canvas_get_file_download_url returns the url field", async () => {
        const get = vi.fn().mockResolvedValue({ id: 7, url: "https://canvas.example.com/files/7/download?token=abc" });
        const tool = findTool("canvas_get_file_download_url");
        const result = await tool.handler(
            { file_id: 7 },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith("/api/v1/files/7", {});
        expect(result.content[0].text).toContain("https://canvas.example.com/files/7/download");
    });

    it("canvas_delete_file calls delete for the file", async () => {
        const del = vi.fn().mockResolvedValue({ id: 99, deleted: true });
        const tool = findTool("canvas_delete_file");
        const result = await tool.handler(
            { file_id: 99 },
            { canvas: fakeCanvas({ delete: del }) },
        );
        expect(del).toHaveBeenCalledWith("/api/v1/files/99");
        expect(result.content[0].text).toContain("deleted");
    });
});
