import { z } from "zod";
import { CanvasError } from "./errors.js";

export interface UploadFile {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
    contentType?: string;
}

export interface UploadOptions {
    parentFolderPath?: string;
    onDuplicate?: "overwrite" | "rename";
}

export interface UploadSlot {
    upload_url: string;
    upload_params: Record<string, string>;
    file_param: string;
}

export interface UploadedFile {
    id: string;
    display_name?: string;
    filename?: string;
    size?: number;
    "content-type"?: string;
    upload_status?: string;
}

export const uploadSlotSchema = z.object({
    upload_url: z.string().url(),
    upload_params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
    file_param: z.string().optional(),
});

const uploadedFileSchema = z.looseObject({
    id: z.union([z.string(), z.number()]).transform(String),
    display_name: z.string().optional(),
    filename: z.string().optional(),
    size: z.number().optional(),
    "content-type": z.string().optional(),
    upload_status: z.string().optional(),
});

export function parseUploadedFile(body: unknown): UploadedFile {
    const parsed = uploadedFileSchema.safeParse(body);
    if (!parsed.success) throw new CanvasError(502, "Canvas upload confirmation did not include a file id.");
    const { id, display_name, filename, size, upload_status } = parsed.data;
    const contentType = parsed.data["content-type"];
    return {
        id,
        ...(display_name !== undefined ? { display_name } : {}),
        ...(filename !== undefined ? { filename } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(contentType !== undefined ? { "content-type": contentType } : {}),
        ...(upload_status !== undefined ? { upload_status } : {}),
    };
}
