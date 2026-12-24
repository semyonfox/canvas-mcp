import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError, nextStep } from "../canvas/errors.js";
import { idString as id } from "./canvas-id.js";
import { withOmittedItems } from "./modules.js";

// one Canvas request each, so these keep a very large course inside a client's tool timeout
const MAX_PAGES = 80;
const MAX_FILES = 150;

const text = z.string().nullish();
const locked = z.boolean().nullish();

const moduleItem = z.object({ type: z.string(), title: text, content_id: id.nullish(), page_url: text, external_url: text });
const modulesSchema = z.array(z.object({ name: text, items: z.array(moduleItem).optional() }));
const assignmentsSchema = z.array(z.object({ id, name: text, description: text, locked_for_user: locked }));
const announcementsSchema = z.array(z.object({
    id,
    title: text,
    message: text,
    attachments: z.array(z.object({ id })).nullish(),
}));
const pageSchema = z.object({
    url: z.string(),
    title: text,
    body: text,
    created_at: text,
    updated_at: text,
    published: z.boolean().nullish(),
    locked_for_user: locked,
    lock_explanation: text,
});
// the download link is left out because it grows every row and canvas_get_file returns a fresh one
const fileSchema = z.object({
    id,
    display_name: text,
    "content-type": text,
    size: z.number().nullish(),
    created_at: text,
    updated_at: text,
    locked_for_user: locked,
    lock_explanation: text,
    unlock_at: text,
    lock_at: text,
});

interface Place {
    type: "module" | "page" | "assignment" | "announcement" | "syllabus" | "front page";
    title?: string | undefined;
    id?: string;
    locked?: true;
}
interface Refusal {
    reason: string;
    status?: number;
}
type Found = Map<string, Place[]>;
export type FoundPage = Omit<z.infer<typeof pageSchema>, "body"> & { found_in: Place[] };
export type FoundFile = z.infer<typeof fileSchema> & { found_in: Place[] };

function refusal(error: unknown): Refusal {
    // canvas's own message can hold a signed link, so only the status and advice are passed on
    if (error instanceof CanvasError) return { status: error.status, reason: `Canvas refused it (HTTP ${error.status}).${nextStep(error.status, "", false)}` };
    return { reason: "Canvas sent an answer this server could not read." };
}

function add(found: Found, key: string, place: Place): void {
    const places = found.get(key);
    if (places) places.push(place);
    else found.set(key, [place]);
}

/** file ids and page slugs that some course HTML links to on this Canvas. Other sites' links are ignored */
export function canvasLinks(html: string | null | undefined, origin: string, courseId: string) {
    const files = new Set<string>();
    const pages = new Set<string>();
    for (const [, raw] of (html ?? "").matchAll(/(?:href|src|data-api-endpoint)\s*=\s*["']([^"']+)["']/gi)) {
        const link = (raw ?? "").replaceAll("&amp;", "&");
        if (!URL.canParse(link, origin)) continue;
        const url = new URL(link, origin);
        if (url.origin !== origin) continue;
        const path = url.pathname.replace(/^\/api\/v1/, "");
        const file = /^(?:\/(?:courses|groups|users)\/\d+)?\/files\/(\d+)(?:\/|$)/.exec(path)?.[1];
        if (file) files.add(file);
        const page = /^\/courses\/(\d+)\/(?:pages|wiki)\/([^/]+)/.exec(path);
        if (page?.[2] && page[1] === courseId) pages.add(safeDecode(page[2]));
    }
    return { files, pages };
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

/** finds a course's pages and file ids from what Canvas already shows this user elsewhere in the course */
export async function searchCourse(canvas: CanvasClient, courseId: string) {
    const base = `/api/v1/courses/${courseId}`;
    const files: Found = new Map();
    const slugs: Found = new Map();
    const searched: string[] = [];
    const not_searched: Array<{ where: string } & Refusal> = [];

    const scan = (html: string | null | undefined, place: Place): void => {
        const links = canvasLinks(html, canvas.origin, courseId);
        for (const file of links.files) add(files, file, place);
        for (const page of links.pages) add(slugs, page, place);
    };
    const route = async (where: string, read: () => Promise<void>): Promise<void> => {
        try {
            await read();
            searched.push(where);
        } catch (error) {
            not_searched.push({ where, ...refusal(error) });
        }
    };

    await Promise.all([
        route("modules", async () => {
            const raw = await canvas.collectPaginated<Record<string, unknown>>(`${base}/modules`, { per_page: 100, include: ["items"] });
            const modules = modulesSchema.parse(await Promise.all(raw.map((mod) => withOmittedItems(canvas, courseId, mod, undefined))));
            for (const mod of modules) {
                for (const item of mod.items ?? []) {
                    const place: Place = { type: "module", title: mod.name ?? undefined };
                    if (item.type === "File" && item.content_id) add(files, item.content_id, place);
                    if (item.type === "Page" && item.page_url) add(slugs, item.page_url, place);
                    if (item.external_url) scan(`href="${item.external_url}"`, place);
                }
            }
        }),
        // the list, because reading one assignment can mark it viewed in its module
        route("assignments", async () => {
            for (const { id, name, description, locked_for_user } of assignmentsSchema.parse(await canvas.collectPaginated(`${base}/assignments`, { per_page: 100 }))) {
                scan(description, { type: "assignment", id, title: name ?? undefined, ...(locked_for_user ? { locked: true } : {}) });
            }
        }),
        route("announcements", async () => {
            for (const { id, title, message, attachments } of announcementsSchema.parse(await canvas.collectPaginated(`${base}/discussion_topics`, { per_page: 100, only_announcements: true }))) {
                const place: Place = { type: "announcement", id, title: title ?? undefined };
                scan(message, place);
                for (const file of attachments ?? []) add(files, file.id, place);
            }
        }),
        route("syllabus", async () => {
            const course = z.object({ syllabus_body: text }).parse(await canvas.get(base, { include: ["syllabus_body"] }));
            scan(course.syllabus_body, { type: "syllabus" });
        }),
        route("front page", async () => {
            const front = await canvas.get(`${base}/front_page`).catch((error: unknown) => {
                if (error instanceof CanvasError && error.status === 404) return null;
                throw error;
            });
            if (front) add(slugs, pageSchema.parse(front).url, { type: "front page" });
        }),
    ]);

    const pages = new Map<string, FoundPage>();
    const pages_refused: Array<{ page_url: string; found_in: Place[] } & Refusal> = [];
    const read = new Set<string>();
    for (;;) {
        const next = [...slugs.keys()].filter((slug) => !read.has(slug)).slice(0, MAX_PAGES - read.size);
        if (next.length === 0) break;
        for (const slug of next) read.add(slug);
        await Promise.all(next.map(async (slug) => {
            try {
                const { body, ...page } = pageSchema.parse(await canvas.get(`${base}/pages/${encodeURIComponent(slug)}`));
                scan(body, { type: "page", id: page.url, title: page.title ?? undefined });
                // an old slug still opens a renamed page, so key on the address Canvas gives back
                const found_in = [...(pages.get(page.url)?.found_in ?? []), ...(slugs.get(slug) ?? [])];
                pages.set(page.url, { ...page, found_in });
            } catch (error) {
                pages_refused.push({ page_url: slug, found_in: slugs.get(slug) ?? [], ...refusal(error) });
            }
        }));
    }
    searched.push(`${pages.size} pages`);
    return { files, pages: [...pages.values()], pages_refused, pages_skipped: slugs.size - read.size, searched, not_searched };
}

/** opens each found file's details, which is where Canvas says whether it is locked and until when */
export async function openFiles(canvas: CanvasClient, found: Found) {
    const files: FoundFile[] = [];
    const files_refused: Array<{ file_id: string; found_in: Place[] } & Refusal> = [];
    await Promise.all([...found].slice(0, MAX_FILES).map(async ([file_id, found_in]) => {
        try {
            files.push({ ...fileSchema.parse(await canvas.get(`/api/v1/files/${file_id}`)), found_in });
        } catch (error) {
            files_refused.push({ file_id, found_in, ...refusal(error) });
        }
    }));
    return { files, files_refused, files_skipped: Math.max(0, found.size - MAX_FILES) };
}
