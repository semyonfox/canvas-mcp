import { z } from "zod";
import type { CanvasClient } from "../canvas/client.js";
import { CanvasError } from "../canvas/errors.js";
import type { SubmissionAttachment } from "./submissions.js";

const fileMetaSchema = z.looseObject({ filename: z.string().optional(), size: z.number().optional() });

// ADR-0002
// Canvas can assign copies new IDs and hides the original ID, so match copies by filename and size
export async function matchAttachments(
    canvas: CanvasClient,
    requestedIds: readonly string[],
    attachments: readonly SubmissionAttachment[],
    knownFiles: ReadonlyMap<string, { filename?: string; size?: number }> = new Map(),
): Promise<{ missing: string[]; copied: Record<string, string> }> {
    const unclaimed = attachments.filter((attached) => !requestedIds.includes(attached.id));
    const missing: string[] = [];
    const copied: Record<string, string> = {};
    for (const id of requestedIds) {
        if (attachments.some((attached) => attached.id === id)) continue;
        // report the attachment as missing if its metadata is unavailable, including on access denial
        const meta = knownFiles.get(id) ?? await canvas
            .get<unknown>(`/api/v1/files/${id}`)
            .then((body) => fileMetaSchema.safeParse(body).data)
            .catch((error: unknown) => {
                if (!(error instanceof CanvasError) || error.status >= 500) throw error;
                return undefined;
            });
        const index = meta?.filename !== undefined && meta.size !== undefined
            ? unclaimed.findIndex((attached) => attached.filename === meta.filename && attached.size === meta.size)
            : -1;
        if (index === -1) {
            missing.push(id);
            continue;
        }
        const [copy] = unclaimed.splice(index, 1);
        if (copy) copied[id] = copy.id;
    }
    return { missing, copied };
}
