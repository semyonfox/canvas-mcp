export class FileTextError extends Error {}

const TEXT_EXTENSIONS = new Set([
    "txt", "md", "mdx", "rst", "csv", "tsv", "log", "json", "jsonl", "xml", "yaml", "yml", "toml", "ini",
    "tex", "sql", "css", "scss", "js", "ts", "jsx", "tsx", "mjs", "cjs", "cts", "mts", "py", "java", "c",
    "h", "cpp", "hpp", "cc", "cxx", "cs", "go", "rs", "rb", "php", "r", "m", "kt", "scala", "swift", "sh",
    "bash", "zsh", "ps1", "lua", "hs", "ipynb",
]);

export function fileFormat(name: string, contentType: string) {
    const mime = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
    if (extension === "pdf" || mime === "application/pdf") return "pdf";
    if (extension === "docx" || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
        return "docx";
    }
    if (extension === "pptx" || mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") {
        return "pptx";
    }
    if (["html", "htm"].includes(extension) || mime === "text/html" || mime === "application/xhtml+xml") return "html";
    if (TEXT_EXTENSIONS.has(extension) || mime.startsWith("text/") || /^application\/(json|xml|javascript|csv)$/.test(mime)) {
        return "text";
    }
    return null;
}

type Format = NonNullable<ReturnType<typeof fileFormat>>;

async function pdfText(bytes: Uint8Array): Promise<string> {
    const { extractText, getDocumentProxy, getMeta } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0, maxImageSize: 16_777_216 });
    try {
        const { info } = await getMeta(pdf);
        if (info.EncryptFilterName) throw new FileTextError("Encrypted PDFs cannot be read.");
        const pages: string[] = [];
        for (let page = 1; page <= pdf.numPages; page++) {
            const { text } = await extractText(pdf, { pages: [page], mergePages: true });
            if (text.trim()) pages.push(`--- Page ${page} ---\n${text.trim()}`);
        }
        if (!pages.length) throw new FileTextError("This PDF has no text layer. It may be a scan.");
        return pages.join("\n\n");
    } finally {
        await pdf.loadingTask.destroy();
    }
}

// older Windows editors save notes and CSVs as windows-1252, which is rarely valid UTF-8
function plainText(bytes: Uint8Array): string {
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder("windows-1252").decode(bytes);
    }
}

export async function extractFileText(bytes: Uint8Array, format: Format): Promise<string> {
    try {
        if (format === "pdf") return await pdfText(bytes);
        if (format === "docx" || format === "pptx") {
            const { officeText } = await import("./office.js");
            return officeText(bytes, format);
        }
        const text = plainText(bytes);
        if (text.includes("\0")) throw new FileTextError("This file contains binary data.");
        if (format === "text") return text;
        const { htmlText } = await import("./markup.js");
        return htmlText(text);
    } catch (error) {
        if (error instanceof FileTextError) throw error;
        if (error instanceof Error && error.name === "PasswordException") {
            throw new FileTextError("Encrypted PDFs cannot be read.");
        }
        throw new FileTextError(`Could not read the ${format.toUpperCase()} file. It may be corrupt.`);
    }
}
