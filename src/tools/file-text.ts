import { z } from "zod";
import { CanvasError } from "../canvas/errors.js";
import { extractFileText, fileFormat, FileTextError } from "../file-text/extract.js";
import { canvasId } from "./canvas-id.js";
import { defineTools, jsonErrorResult, jsonResult } from "./types.js";

const metadata = z.object({
    id: canvasId,
    display_name: z.string().optional(),
    filename: z.string().optional(),
    "content-type": z.string().nullish(),
    size: z.number().int().nonnegative().optional(),
    updated_at: z.string().nullish(),
    locked_for_user: z.boolean().optional(),
    url: z.string().nullish(),
});

function unreadable(reason: string) {
    return jsonErrorResult({ error: `${reason} Use canvas_get_file for the download link.` });
}

function page(text: string, offset: number, limit: number) {
    // count Unicode characters without splitting surrogate pairs or copying the whole document
    let total = 0;
    let chunk = "";
    for (const char of text) {
        if (total >= offset && total < offset + limit) chunk += char;
        total++;
    }
    return {
        total_chars: total,
        text: chunk,
        ...(offset + limit < total ? { next_offset: offset + limit } : {}),
    };
}

export const fileTextTools = defineTools({
    name: "canvas_get_file_text",
    description:
        "Read text from a Canvas file up to 25 MB. Supports PDF, DOCX, PPTX with speaker notes, HTML, " +
        "plain text, source code and CSV. PDF pages and slides are numbered. Pass next_offset as offset to continue.",
    inputSchema: z.object({
        file_id: canvasId,
        offset: z.number().int().nonnegative().default(0),
        max_chars: z.number().int().positive().max(100_000).default(20_000),
    }),
    handler: async ({ file_id, offset, max_chars }, { canvas }) => {
        let raw: unknown;
        try {
            raw = await canvas.get(`/api/v1/files/${file_id}`);
        } catch (error) {
            const status = error instanceof CanvasError ? ` (HTTP ${error.status})` : "";
            return jsonErrorResult({ error: `Could not get file metadata from Canvas${status}.` });
        }
        const { data: file } = metadata.safeParse(raw);
        if (!file) return jsonErrorResult({ error: "Canvas did not return valid file metadata." });
        if (file.locked_for_user) return jsonErrorResult({ error: "Canvas has locked this file for you." });
        if (!file.url) return jsonErrorResult({ error: "Canvas did not return a download URL for this file." });

        const display_name = file.display_name ?? file.filename ?? "";
        const content_type = file["content-type"] ?? "";
        const format = fileFormat(display_name, content_type);
        if (!format) return unreadable("Unsupported file format.");
        try {
            const bytes = await canvas.downloadFile(file.url, file.size ?? 0);
            const text = await extractFileText(bytes, format);
            if (!text.trim()) return unreadable("The file contains no readable text.");
            const result = page(text, offset, max_chars);
            if (!result.text) return jsonErrorResult({ error: `offset must be below ${result.total_chars}.` });
            return jsonResult({
                id: file.id,
                display_name,
                content_type,
                size: file.size ?? bytes.byteLength,
                updated_at: file.updated_at ?? null,
                ...result,
            });
        } catch (error) {
            if (error instanceof CanvasError || error instanceof FileTextError) return unreadable(error.message);
            return unreadable("Could not read the file.");
        }
    },
});
