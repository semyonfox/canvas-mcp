import { Parser, type Handler } from "htmlparser2";

const hidden = new Set(["head", "script", "style", "template"]);
const blocks = new Set(["p", "br", "li", "div", "section", "article", "pre", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);

export function htmlText(html: string): string {
    let text = "";
    let skip = 0;
    parseMarkup(html, {
        onopentag(name) {
            if (hidden.has(name)) skip++;
            if (!skip && blocks.has(name)) text += "\n";
        },
        ontext(value) {
            if (!skip) text += value;
        },
        onclosetag(name) {
            if (hidden.has(name)) skip--;
            if (!skip && blocks.has(name)) text += "\n";
            if (!skip && (name === "td" || name === "th")) text += " ";
        },
    });
    return text.split(/\n+/).map((line) => line.trim()).filter(Boolean).join("\n");
}

export function parseXml(xml: string, events: Partial<Handler>): void {
    parseMarkup(xml, events, true);
}

function parseMarkup(source: string, events: Partial<Handler>, xmlMode = false): void {
    let depth = 0;
    const parser = new Parser({
        ...events,
        onopentag(name, attrs, implied) {
            if (++depth > 512) throw new Error("Excessive nesting");
            events.onopentag?.(name, attrs, implied);
        },
        onclosetag(name, implied) {
            // in XML only self-closing tags may omit the end tag
            if (xmlMode && implied && source[parser.endIndex - 1] !== "/") throw new Error("Unclosed XML tag");
            depth--;
            events.onclosetag?.(name, implied);
        },
    }, { xmlMode });
    parser.end(source);
}
