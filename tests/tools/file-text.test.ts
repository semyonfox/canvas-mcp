import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fileTools } from "../../src/tools/files.js";
import { API, fakeNetwork, fileJson, json, on, run } from "../fixtures/uploads.js";

const url = "https://storage.example/file?signature=do-not-leak";
const updated = "2026-10-25T10:00:00Z";

async function read(
    name: string,
    body: string | Uint8Array,
    args: { offset?: number; max_chars?: number } = {},
    fields: Record<string, unknown> = {},
) {
    const bytes = typeof body === "string" ? strToU8(body) : body;
    const metadata = fileJson({
        display_name: name, "content-type": "application/octet-stream", size: bytes.length, updated_at: updated, url, ...fields,
    });
    const { canvas, calls } = fakeNetwork([
        on("GET", `${API}/files/900`, () => json(200, metadata)),
        on("GET", url, () => new Response(new Uint8Array(bytes))),
    ]);
    const result = await run(fileTools, "canvas_get_file_text", { file_id: "900", ...args }, canvas);
    return { result, calls };
}

function pdf(secondPage: string) {
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 200 200] >>",
        "<< /Type /Page /Parent 2 0 R >>",
        "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        `<< /Length ${secondPage.length} >>\nstream\n${secondPage}\nendstream`,
    ];
    let data = "%PDF-1.4\n";
    let xref = "0000000000 65535 f \n";
    for (const [index, object] of objects.entries()) {
        xref += `${String(data.length).padStart(10, "0")} 00000 n \n`;
        data += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    return `${data}xref\n0 7\n${xref}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF`;
}

describe("canvas_get_file_text", () => {
    it("pages through Unicode source without losing whitespace or exposing the download URL", async () => {
        const source = "a".repeat(19_999) + "𝛑\n  b\n";
        const { result, calls } = await read("math.py", source);
        expect(calls.map((call) => call.url)).toEqual([`${API}/files/900`, url]);
        expect(calls[0]?.headers.get("authorization")).toBe("Bearer secret-token");
        expect(calls[1]?.headers.has("authorization")).toBe(false);
        expect(result.structuredContent).toEqual({
            id: "900", display_name: "math.py", content_type: "application/octet-stream",
            size: Buffer.byteLength(source), updated_at: updated, total_chars: 20_005,
            text: "a".repeat(19_999) + "𝛑", next_offset: 20_000,
        });
        const first = z.object({ text: z.string(), next_offset: z.number() }).parse(result.structuredContent);
        const { result: last } = await read("math.py", source, { offset: first.next_offset, max_chars: 5 });
        expect(last.structuredContent).not.toHaveProperty("next_offset");
        const tail = z.object({ text: z.string() }).parse(last.structuredContent);
        expect(first.text + tail.text).toBe(source);
    });

    it.each([
        ["data.csv", "id,mark\n1,90\n", "id,mark\n1,90\n"],
        ["lecture.txt", " lecture notes ", " lecture notes "],
        ["brief.html", "<style>p{}</style><p>A &amp; B<br>2 &lt; 3</p><script>hidden</script>", "A & B\n2 < 3"],
    ])("reads %s", async (name, body, text) => {
        const { result } = await read(name, body);
        expect(result.structuredContent).toMatchObject({ text });
    });

    it("uses the Canvas MIME type and keeps PDF page numbers after blank pages", async () => {
        const body = pdf("BT /F1 12 Tf 10 100 Td (Week two) Tj ET");
        const { result } = await read("Lecture", body, {}, { "content-type": "application/pdf" });
        expect(result.structuredContent).toMatchObject({ text: "--- Page 2 ---\nWeek two", content_type: "application/pdf" });
    });

    it("joins Word runs, keeps paragraphs and decodes XML entities", async () => {
        const docx = zipSync({
            "word/document.xml": strToU8(`<w:document><w:body>
                <w:p><w:r><w:t>Dead</w:t></w:r><w:r><w:t>line &amp; marks</w:t></w:r></w:p>
                <w:p><w:r><w:t>Friday</w:t><w:tab/><w:t>30%</w:t></w:r></w:p>
            </w:body></w:document>`),
        });
        const { result } = await read("brief.docx", docx);
        expect(result.structuredContent).toMatchObject({ text: "Deadline & marks\nFriday\t30%" });
    });

    it("uses presentation order and follows the slide's link to its speaker notes", async () => {
        const pptx = zipSync({
            "ppt/presentation.xml": strToU8(`<p:presentation><p:sldIdLst>
                <p:sldId r:id="b"/><p:sldId r:id="a"/>
            </p:sldIdLst></p:presentation>`),
            "ppt/_rels/presentation.xml.rels": strToU8(`<Relationships>
                <Relationship Id="a" Target="slides/slide1.xml"/>
                <Relationship Id="b" Target="/ppt/slides/slide4.xml"/>
            </Relationships>`),
            "ppt/slides/slide1.xml": strToU8("<a:p><a:t>Conclusion</a:t></a:p>"),
            "ppt/slides/slide4.xml": strToU8("<a:p><a:t>Introduction</a:t></a:p>"),
            "ppt/slides/_rels/slide4.xml.rels": strToU8(`<Relationships>
                <Relationship Target="../notesSlides/notesSlide8.xml" Id="notes"/>
            </Relationships>`),
            "ppt/notesSlides/notesSlide8.xml": strToU8("<a:p><a:t>Ask about last week</a:t></a:p>"),
        });
        const { result } = await read("lecture.pptx", pptx);
        expect(result.structuredContent).toMatchObject({
            text: "--- Slide 1 ---\nIntroduction\nSpeaker notes: Ask about last week\n\n--- Slide 2 ---\nConclusion",
        });
    });

    it.each([
        [{ locked_for_user: true }, "locked"],
        [{ url: null }, "download URL"],
        [{ size: 25 * 1024 * 1024 + 1 }, "25 MB"],
    ])("stops at metadata for %o", async (fields, reason) => {
        const { result, calls } = await read("brief.txt", "hidden", {}, fields);
        expect(calls).toHaveLength(1);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain(reason);
    });

    it("does not echo signed URLs from a Canvas metadata error", async () => {
        const { canvas } = fakeNetwork([on("GET", `${API}/files/900`, () => json(403, { message: url }))]);
        const result = await run(fileTools, "canvas_get_file_text", { file_id: 900 }, canvas);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("403");
        expect(result.content[0].text).not.toContain(url);
    });

    it.each([
        ["scan.pdf", pdf("10 10 80 80 re f"), "no text layer"],
        ["broken.pdf", "not a PDF", "corrupt"],
        ["broken.docx", "not a zip", "corrupt"],
        ["truncated.docx", zipSync({ "word/document.xml": strToU8("<w:t>Partial</w:t>") }).slice(0, -22), "corrupt"],
        ["image.png", "unsupported", "Unsupported"],
        ["empty.txt", "  ", "no readable text"],
    ])("explains how to download %s instead of returning empty text", async (name, body, reason) => {
        const { result } = await read(name, body);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain(reason);
        expect(result.content[0].text).toContain("canvas_get_file");
        expect(result.content[0].text).not.toContain("do-not-leak");
    });

    it("rejects offsets beyond the last character and lengths over the limit", async () => {
        const { result } = await read("notes.txt", "abc", { offset: 3 });
        expect(result.isError).toBe(true);
        await expect(read("notes.txt", "abc", { max_chars: 100_001 })).rejects.toThrow();
    });

    it("stops inflating Office XML even when its declared size is small", async () => {
        const docx = zipSync({ "word/document.xml": new Uint8Array(32 * 1024 * 1024 + 1) });
        new DataView(docx.buffer, docx.byteOffset).setUint32(22, 1, true);
        const { result } = await read("large.docx", docx);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("32 MB");
    }, 30_000);
});
