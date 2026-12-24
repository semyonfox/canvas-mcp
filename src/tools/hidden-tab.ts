import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError } from "../canvas/errors.js";
import { openFiles, searchCourse, type FoundFile, type FoundPage } from "./course-search.js";

const tabsSchema = z.array(z.object({ id: z.string() }));
const LABELS = { files: "Files", pages: "Pages" };
type Tab = keyof typeof LABELS;

/** says why canvas refused the listing, or rethrows when a search of the course could not help either */
async function refusedListing(canvas: CanvasClient, courseId: string, tab: Tab, error: unknown) {
    if (!(error instanceof CanvasError) || ![401, 403, 404].includes(error.status)) throw error;
    // canvas words these refusals by locale, so the course's own tabs say which one this is
    const tabs = tabsSchema.safeParse(await canvas.get(`/api/v1/courses/${courseId}/tabs`).catch(() => null));
    if (!tabs.success) throw error;
    const reason = tabs.data.some(({ id }) => id === tab)
        ? error.message
        : `This course hides its ${LABELS[tab]} tab, so Canvas will not list its ${tab}.`;
    return { status: error.status, reason };
}

type Search = Awaited<ReturnType<typeof searchCourse>>;

function summary(tab: Tab, search: Search, found: ReadonlyArray<FoundFile | FoundPage>, skipped: number): string {
    const locked = found.filter((row) => row.locked_for_user).length;
    return [
        `Retrying the listing will not help. These ${tab} were found through the rest of the course instead, and found_in says where.`,
        tab === "files"
            ? "Read one with canvas_get_file_text, or get its download link with canvas_get_file."
            : "Read one with canvas_get_page, passing its url as page_url_or_id.",
        `The list can be incomplete, because ${tab} that nothing links to cannot be found. If one is missing, ask the lecturer for it.`,
        ...(locked > 0 ? [`${locked} locked by Canvas: see locked_for_user, unlock_at and lock_at on each.`] : []),
        ...(skipped > 0 ? [`${skipped} more were found but not opened, to keep this call short.`] : []),
        ...(search.not_searched.length > 0 ? ["Some places could not be searched: see not_searched."] : []),
    ].join(" ");
}

function assertSearched(search: Search, refused: { status: number; reason: string }): void {
    if (search.searched.length > 0) return;
    const reasons = search.not_searched.map(({ where, reason }) => `${where}: ${reason}`).join(" ");
    throw new CanvasError(refused.status, `${refused.reason} Nothing else in the course could be read either. ${reasons}`);
}

export async function findFiles(
    canvas: CanvasClient,
    courseId: string,
    error: unknown,
    keep: (files: FoundFile[]) => FoundFile[],
) {
    const listing_refused = await refusedListing(canvas, courseId, "files", error);
    const search = await searchCourse(canvas, courseId);
    assertSearched(search, listing_refused);
    const opened = await openFiles(canvas, search.files);
    const { searched, not_searched, pages_refused } = search;
    return {
        listing_refused,
        note: summary("files", search, opened.files, opened.files_skipped),
        files: keep(opened.files),
        files_refused: opened.files_refused,
        searched,
        not_searched,
        pages_refused,
    };
}

export async function findPages(
    canvas: CanvasClient,
    courseId: string,
    error: unknown,
    keep: (pages: FoundPage[]) => FoundPage[],
) {
    const listing_refused = await refusedListing(canvas, courseId, "pages", error);
    const search = await searchCourse(canvas, courseId);
    assertSearched(search, listing_refused);
    const { pages, pages_refused, pages_skipped, searched, not_searched } = search;
    return { listing_refused, note: summary("pages", search, pages, pages_skipped), pages: keep(pages), pages_refused, searched, not_searched };
}

/** the listing options canvas would have applied, for rows gathered one by one */
export function filterRows<Row extends Record<string, unknown>>(
    rows: Row[],
    options: { name: string; search?: string | undefined; sort?: string | undefined; order?: "asc" | "desc" | undefined },
): Row[] {
    const wanted = options.search?.toLowerCase();
    const key = options.sort ?? options.name;
    const kept = rows.filter((row) => !wanted || String(row[options.name] ?? "").toLowerCase().includes(wanted));
    kept.sort((a, b) => String(a[key] ?? "").localeCompare(String(b[key] ?? ""), "en", { numeric: true }));
    return options.order === "desc" ? kept.reverse() : kept;
}
