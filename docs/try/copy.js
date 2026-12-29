"use strict";

const byId = id => document.getElementById(id);

async function copy(source) {
    try {
        await navigator.clipboard.writeText(source.textContent);
        return true;
    } catch {
        const folded = source.closest("details:not([open])");
        if (folded) folded.open = true;
        document.getSelection().selectAllChildren(source);
        const copied = document.execCommand("copy");
        if (copied && folded) folded.open = false;
        return copied;
    }
}

for (const button of document.querySelectorAll(".copy")) {
    const label = button.textContent;
    const status = document.createElement("span");
    let timer;
    status.className = "copy-status";
    status.setAttribute("role", "status");
    button.after(status);
    button.hidden = false;
    button.addEventListener("click", async () => {
        clearTimeout(timer);
        status.textContent = "";
        const done = await copy(byId(button.dataset.copy));
        button.textContent = done ? button.dataset.done ?? "Copied" : label;
        status.classList.toggle("sr", done);
        status.textContent = done ? "Copied" : "Your browser blocked copying. The text is selected, so copy it from there.";
        if (done) timer = setTimeout(() => button.textContent = label, 4000);
    });
}
