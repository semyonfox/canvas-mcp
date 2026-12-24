import { posix } from "node:path";
import { Unzip, UnzipInflate, unzipSync } from "fflate";
import { FileTextError } from "./extract.js";
import { parseXml } from "./markup.js";

const MAX_INFLATED = 32 * 1024 * 1024;
const PRESENTATION_PART = /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/(_rels\/)?[^/]+\.xml(\.rels)?|notesSlides\/[^/]+\.xml)$/;

function readParts(bytes: Uint8Array, format: "docx" | "pptx") {
    // check the central directory without inflating anything. Unzip alone accepts truncated archives
    unzipSync(bytes, { filter: () => false });
    const parts = new Map<string, string>();
    let remaining = MAX_INFLATED;
    const zip = new Unzip((entry) => {
        if (format === "docx" ? entry.name !== "word/document.xml" : !PRESENTATION_PART.test(entry.name)) return;
        const decoder = new TextDecoder("utf-8", { fatal: true });
        let xml = "";
        entry.ondata = (error, chunk, final) => {
            if (error) throw error;
            remaining -= chunk.length;
            if (remaining < 0) throw new FileTextError("Office text expands beyond the 32 MB limit.");
            xml += decoder.decode(chunk, { stream: !final });
            if (final) parts.set(entry.name, xml);
        };
        entry.start();
    });
    zip.register(UnzipInflate);
    // bound each inflate call even when the archive understates the original size
    const step = 4096;
    for (let i = 0; i < bytes.length; i += step) {
        zip.push(bytes.subarray(i, i + step), i + step >= bytes.length);
    }
    return parts;
}

function runs(xml: string): string {
    let text = "";
    let inText = false;
    let slideNumber = false;
    parseXml(xml, {
        onopentag(name, attrs) {
            if (name === "p:ph" && attrs.type === "sldNum") slideNumber = true;
            if (name === "w:t" || name === "a:t") inText = true;
            if (name === "w:tab") text += "\t";
            if (name === "w:br" || name === "a:br") text += "\n";
        },
        ontext(value) {
            if (inText && !slideNumber) text += value;
        },
        onclosetag(name) {
            if (name === "p:sp") slideNumber = false;
            if (name === "w:t" || name === "a:t") inText = false;
            if (name === "w:p" || name === "a:p") text += "\n";
        },
    });
    return text.trim();
}

function relationships(parts: Map<string, string>, part: string) {
    const directory = posix.dirname(part);
    const xml = parts.get(`${directory}/_rels/${posix.basename(part)}.rels`);
    const targets = new Map<string, string>();
    if (!xml) return targets;
    parseXml(xml, {
        onopentag(name, { Id, Target, TargetMode }) {
            if (name === "Relationship" && Id && Target && TargetMode !== "External") {
                targets.set(Id, posix.resolve("/", directory, Target).slice(1));
            }
        },
    });
    return targets;
}

export function officeText(bytes: Uint8Array, format: "docx" | "pptx"): string {
    const parts = readParts(bytes, format);
    function take(path: string) {
        const xml = parts.get(path);
        if (!xml) throw new Error("Missing Office document part");
        parts.delete(path);
        return xml;
    }
    if (format === "docx") return runs(take("word/document.xml"));

    const presentation = "ppt/presentation.xml";
    const targets = relationships(parts, presentation);
    const slides: string[] = [];
    let number = 0;
    parseXml(take(presentation), {
        onopentag(name, attrs) {
            if (name !== "p:sldId") return;
            number++;
            const path = targets.get(attrs["r:id"] ?? "");
            if (!path?.startsWith("ppt/slides/")) throw new Error("Missing slide");
            const text = runs(take(path));
            const notesPath = [...relationships(parts, path).values()].find((target) => target.startsWith("ppt/notesSlides/"));
            const notes = notesPath && runs(take(notesPath));
            if (!text && !notes) return;
            slides.push([`--- Slide ${number} ---`, text, notes && `Speaker notes: ${notes}`].filter(Boolean).join("\n"));
        },
    });
    return slides.join("\n\n");
}
