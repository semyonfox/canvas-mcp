import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError } from "../canvas/errors.js";

const tabsSchema = z.array(z.object({ id: z.string() }));

const TABS = {
    files: { label: "Files", next: "Pass a File item's content_id to canvas_get_file or canvas_get_file_text as file_id." },
    pages: { label: "Pages", next: "Pass a Page item's page_url to canvas_get_page as page_url_or_id." },
};

export async function explainHiddenTab(
    canvas: CanvasClient,
    courseId: string,
    tab: keyof typeof TABS,
    error: unknown,
): Promise<never> {
    if (!(error instanceof CanvasError) || (error.status !== 403 && error.status !== 404)) throw error;
    // canvas words both refusals by locale and uses them for other causes too, so check the course's tabs
    const tabs = tabsSchema.safeParse(await canvas.get(`/api/v1/courses/${courseId}/tabs`).catch(() => null));
    if (!tabs.success || tabs.data.some(({ id }) => id === tab)) throw error;
    const { label, next } = TABS[tab];
    throw new CanvasError(
        error.status,
        `This course hides its ${label} tab, so Canvas will not list its ${tab} (HTTP ${error.status}). Retrying will not help. Call canvas_list_modules with include=["items"] instead, which usually links to them. ${next}`,
        { body: error.body },
    );
}
