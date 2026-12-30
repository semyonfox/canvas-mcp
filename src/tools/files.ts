import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError } from "../canvas/errors.js";
import type { WriteLevel } from "../write-levels.js";
import { canvasId, idString } from "./canvas-id.js";
import { fileTextTools } from "./file-text.js";
import { filterRows, findFiles } from "./hidden-tab.js";
import { defineTools, jsonErrorResult, jsonResult } from "./types.js";
import { hasUploadSource, readUploadSource, uploadSourceFields } from "./upload-source.js";

const UPLOAD_LEVELS = {
    user: "personal",
    course: "teaching",
    submission: "coursework",
    submission_comment: "coursework",
} as const;

// a file does not say whose it is, but its folder does
async function deleteFileLevel({ file_id }: { file_id: string }, canvas: CanvasClient): Promise<WriteLevel> {
    const file = z.looseObject({ folder_id: idString }).safeParse(await canvas.get(`/api/v1/files/${file_id}`));
    if (!file.success) return "teaching";
    const folder = z.looseObject({
        context_type: z.enum(["User", "Group"]),
        for_submissions: z.boolean().nullish(),
    }).safeParse(await canvas.get(`/api/v1/folders/${file.data.folder_id}`));
    if (!folder.success) return "teaching";
    // handed-in files sit in the student's own folders
    return folder.data.context_type === "User" && folder.data.for_submissions !== true ? "personal" : "coursework";
}

function uploadInitPath(
    target: keyof typeof UPLOAD_LEVELS,
    courseId: string | undefined,
    assignmentId: string | undefined,
): string {
    if (target === "user") return "/api/v1/users/self/files";
    if (!courseId) throw new Error(`course_id is required for target=${target}.`);
    if (target === "course") return `/api/v1/courses/${courseId}/files`;
    if (!assignmentId) throw new Error(`assignment_id is required for target=${target}.`);
    const submission = `/api/v1/courses/${courseId}/assignments/${assignmentId}/submissions/self`;
    return target === "submission" ? `${submission}/files` : `${submission}/comments/files`;
}

function downloadUrlResult(file: unknown, fileId: string | number) {
    const url = file && typeof file === "object" && "url" in file && typeof file.url === "string"
        ? file.url
        : undefined;
    if (url) return jsonResult({ url });

    return jsonErrorResult({ error: `Canvas did not return a download URL for file ${fileId}.` });
}

const fileAndFolderTools = defineTools(
    {
        name: "canvas_list_course_files",
        description:
            "List files in a course. Optionally filter by search_term, content_types, or sort order. Where the course hides its Files tab, this finds the files through its modules, pages, assignments, announcements and syllabus instead, and says where each one is linked. That takes a few seconds.",
        inputSchema: z.object({
            course_id: canvasId,
            search_term: z.string().optional(),
            content_types: z.array(z.string()).optional(),
            sort: z.enum(["name", "size", "created_at", "updated_at", "content_type", "user"]).optional(),
            order: z.enum(["asc", "desc"]).optional(),
        }),
        handler: async (args, { canvas }) => {
            try {
                return jsonResult(await canvas.collectPaginated(`/api/v1/courses/${args.course_id}/files`, {
                    per_page: 100,
                    search_term: args.search_term || undefined,
                    content_types: args.content_types,
                    sort: args.sort,
                    order: args.order,
                }));
            } catch (error) {
                const { content_types, search_term: search, order } = args;
                const sort = args.sort === "content_type" ? "content-type" : args.sort === "name" ? "display_name" : args.sort;
                return jsonResult(await findFiles(canvas, args.course_id, error, (files) => filterRows(
                    // canvas accepts a whole type such as image as well as image/png
                    files.filter((file) => !content_types?.length || content_types.some((type) => `${String(file["content-type"])}/`.startsWith(`${type}/`))),
                    { name: "display_name", search, sort, order },
                )));
            }
        },
    },
    {
        name: "canvas_list_folders",
        description: "List all folders in a course.",
        inputSchema: z.object({
            course_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const folders = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/folders`,
                { per_page: 100 },
            );
            return jsonResult(folders);
        },
    },
    {
        name: "canvas_list_folder_files",
        description: "List files inside a specific folder by folder ID.",
        inputSchema: z.object({
            folder_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const files = await canvas.collectPaginated(`/api/v1/folders/${args.folder_id}/files`, {
                per_page: 100,
            }).catch((error: unknown) => {
                if (!(error instanceof CanvasError) || error.status !== 403) throw error;
                throw new CanvasError(403, `${error.message} Canvas does this when the folder is locked or the course hides its Files tab. Call canvas_list_course_files with the course ID, which finds files through the rest of the course.`);
            });
            return jsonResult(files);
        },
    },
    {
        name: "canvas_get_file",
        description:
            "Get one file's details by ID: name, type, size, dates, and url, a pre-authenticated link to download it. Optionally include user and usage_rights.",
        inputSchema: z.object({
            file_id: canvasId,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const file = await canvas.get(`/api/v1/files/${args.file_id}`, { include: args.include });
            return jsonResult(file);
        },
    },
    {
        name: "canvas_get_file_download_url",
        replacedBy: "canvas_get_file",
        description:
            "Get the pre-authenticated download URL for a file. Returns the url field from the file metadata.",
        inputSchema: z.object({
            file_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const file = await canvas.get(`/api/v1/files/${args.file_id}`, {});
            return downloadUrlResult(file, args.file_id);
        },
    },
    {
        name: "canvas_upload_file",
        writes: { from: "personal", level: ({ target }) => UPLOAD_LEVELS[target] },
        description:
            "Upload a file to Canvas. target=user puts it in the authenticated user's files, target=course in course files " +
            "(needs file-management permission), target=submission stages it for an assignment and returns a file id for " +
            "canvas_submit_assignment file_ids, and target=submission_comment does the same for canvas_post_submission_comment. " +
            "Send the bytes with file_path (on the MCP server host, inside CANVAS_UPLOAD_ROOTS) or content_base64 + filename. " +
            "For a large file the server cannot read, pass filename + size without bytes to get " +
            "an upload slot instead: POST multipart to upload_url with every upload_params field and the file field last. " +
            "If the response body is the file JSON you are done. Otherwise call this tool again with confirm_location set to the Location header.",
        inputSchema: z.object({
            target: z.enum(["user", "course", "submission", "submission_comment"]),
            course_id: canvasId.optional(),
            assignment_id: canvasId.optional(),
            ...uploadSourceFields,
            size: z.number().int().positive().optional().describe("Byte size, only for requesting an upload slot."),
            parent_folder_path: z.string().optional(),
            on_duplicate: z.enum(["rename", "overwrite"]).default("rename"),
            confirm_location: z.string().optional().describe("Location header from an upload-slot response without file JSON. The other fields are ignored."),
        }),
        handler: async (args, { canvas, uploadRoots }) => {
            if (args.confirm_location !== undefined) {
                return jsonResult(await canvas.confirmUploadLocation(args.confirm_location));
            }

            const initPath = uploadInitPath(args.target, args.course_id, args.assignment_id);
            // submission and comment files live outside the folder tree
            const opts = args.target === "submission" || args.target === "submission_comment"
                ? {}
                : {
                    onDuplicate: args.on_duplicate,
                    ...(args.parent_folder_path ? { parentFolderPath: args.parent_folder_path } : {}),
                };

            if (!hasUploadSource(args)) {
                if (!args.filename || args.size === undefined) {
                    throw new Error("Provide file_path or content_base64 to upload, or filename + size to request an upload slot.");
                }
                const slot = await canvas.requestUploadSlot(
                    initPath,
                    {
                        name: args.filename,
                        size: args.size,
                        ...(args.content_type ? { contentType: args.content_type } : {}),
                    },
                    opts,
                );
                return jsonResult({
                    ...slot,
                    expires_in_minutes: 30,
                    next_step:
                        `POST multipart/form-data to upload_url with every upload_params field unchanged, then the bytes as "${slot.file_param}" last. ` +
                        "Do not send the Canvas token there. A body with the file JSON is the finished file. Otherwise call canvas_upload_file with confirm_location set to the Location header.",
                });
            }

            const file = await readUploadSource(args, uploadRoots ?? []);
            return jsonResult(await canvas.uploadFile(initPath, file, opts));
        },
    },

    {
        name: "canvas_delete_file",
        writes: { from: "personal", level: deleteFileLevel },
        checkWith: "canvas_get_file",
        description: "Delete a file by ID: one of your own, or a course file if you have file-management permission.",
        inputSchema: z.object({
            file_id: canvasId,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(`/api/v1/files/${args.file_id}`);
            return jsonResult(result);
        },
    },
);

export const fileTools = [...fileAndFolderTools, ...fileTextTools];
