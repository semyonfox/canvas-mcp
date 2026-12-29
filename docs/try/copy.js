"use strict";

const byId = id => document.getElementById(id);

function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#" + name);
    svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

for (const button of document.querySelectorAll(".copy")) {
    button.prepend(icon("copy"));
    button.hidden = false;
    const status = element("span", "", "copy-status");
    status.setAttribute("role", "status");
    button.after(status);
    button.addEventListener("click", async () => {
        const source = byId(button.dataset.copy);
        const value = source.textContent;
        status.textContent = "";
        try {
            await navigator.clipboard.writeText(value);
            if (source.textContent === value) status.textContent = "Copied";
        } catch {
            if (source.textContent !== value) return;
            const range = document.createRange();
            range.selectNodeContents(source);
            const selection = document.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            status.textContent = "Clipboard blocked. Copy the selected text manually.";
        }
    });
}
