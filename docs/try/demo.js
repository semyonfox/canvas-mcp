"use strict";

const byId = id => document.getElementById(id);
const theme = byId("theme");
const scheme = matchMedia("(prefers-color-scheme: dark)");
const root = document.documentElement;

function applyTheme(dark) {
    root.dataset.theme = dark ? "dark" : "light";
    theme.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
}

applyTheme(scheme.matches);
theme.hidden = false;
theme.addEventListener("click", () => applyTheme(root.dataset.theme !== "dark"));
scheme.addEventListener("change", event => applyTheme(event.matches));

const dialog = document.querySelector("dialog");
const client = byId("client");
const config = byId("config");
const filename = byId("filename");
const announceCopy = button => button.nextElementSibling;

function setup() {
    const codex = client.value === "Codex";
    filename.textContent = codex ? "~/.codex/config.toml" : "claude_desktop_config.json";
    byId("merge").textContent = codex ? "" : "If mcpServers already exists, merge the canvas entry into it.";
    const command = "npx";
    const args = ["-y", "@semyonfox/canvas-mcp"];
    const env = {
        CANVAS_API_TOKEN: "your-token",
        CANVAS_DOMAIN: "your-school.instructure.com",
    };
    config.textContent = codex
        ? `[mcp_servers.canvas]
command = "${command}"
args = ${JSON.stringify(args)}

[mcp_servers.canvas.env]
CANVAS_API_TOKEN = "${env.CANVAS_API_TOKEN}"
CANVAS_DOMAIN = "${env.CANVAS_DOMAIN}"`
        : JSON.stringify({ mcpServers: { canvas: { command, args, env } } }, null, 2);
    announceCopy(dialog.querySelector(".copy")).textContent = "";
}

byId("setup").hidden = false;
byId("setup").addEventListener("click", () => {
    setup();
    dialog.showModal();
});
client.addEventListener("change", setup);
byId("close").addEventListener("click", () => dialog.close());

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

const questions = byId("prompts");
const views = document.querySelector(".views");
const course = byId("course");
const ahead = byId("ahead");
const includeAll = byId("all");
const includeItems = byId("items");
const enrolment = byId("enrolment");
const results = byId("results");
const note = byId("note");
const empty = byId("empty");
let question = "due";
let json = false;
let courseFilter = "";
let moduleCourse = examples.courses[0].id;

function chooseQuestion(value) {
    question = value;
    for (const button of questions.querySelectorAll("button")) {
        button.setAttribute("aria-pressed", String(value === button.value));
    }
    byId("course-filter").hidden = value === "courses";
    byId("enrolment-filter").hidden = value !== "courses";
    byId("range-filter").hidden = byId("status-filter").hidden = value !== "due";
    byId("items-filter").hidden = value !== "modules";
    course.replaceChildren();
    if (value === "due") course.add(new Option("All courses", ""));
    for (const entry of examples.courses) course.add(new Option(entry.name, entry.id));
    course.value = value === "due" ? courseFilter : moduleCourse;
    render();
}

function params() {
    if (question === "courses") {
        return { name: "canvas_list_courses", arguments: { enrollment_state: enrolment.value } };
    }
    if (question === "modules") {
        return {
            name: "canvas_list_modules",
            arguments: { course_id: course.value, ...(includeItems.checked && { include: ["items"] }) },
        };
    }
    return {
        name: "canvas_list_my_coursework",
        arguments: {
            status: includeAll.checked ? "all" : "todo",
            days_back: 7,
            days_ahead: Number(ahead.value),
            ...(course.value && { course_ids: [course.value] }),
        },
    };
}

function row(id, name, detail) {
    const item = element("li");
    const subject = examples.art.get(id);
    const art = element("span", undefined, "subject " + subject);
    art.append(icon(subject));
    const text = element("div", undefined, "description");
    text.append(element("strong", name), element("span", detail));
    item.append(art, text);
    return item;
}

const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", weekday: "short", timeZone: "UTC" });
const times = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

function listRow(data) {
    if (question === "courses") {
        const item = row(data.id, data.name, data.course_code);
        if (enrolment.value === "active") {
            const button = element("button", "Modules", "text-button");
            button.setAttribute("aria-label", "Modules for " + data.name);
            button.append(icon("next"));
            button.addEventListener("click", () => {
                moduleCourse = data.id;
                chooseQuestion("modules");
                course.focus();
            });
            item.append(button);
        }
        return item;
    }
    if (question === "modules") {
        const detail = data.items ? data.items.map(item => item.title).join(" / ") : data.items_count + " pages";
        return row(course.value, data.name, detail);
    }
    const item = row(data.course_id, data.title, data.course);
    const date = new Date(data.due_at);
    const stamp = element("time");
    stamp.dateTime = data.due_at;
    const label = data.status === "missing" ? "Missing" : data.status === "submitted" ? "Submitted" : times.format(date);
    stamp.append(element("strong", dates.format(date)), element("span", label, data.status));
    item.append(stamp);
    return item;
}

function render() {
    const request = params();
    const response = examples.preview(request.name, request.arguments);
    const rows = question === "due" ? response.items : response;
    byId("method").textContent = request.name;
    byId("request").textContent = JSON.stringify(request, null, 2);
    byId("response").textContent = JSON.stringify(response, null, 2);
    for (const status of byId("json-panel").querySelectorAll(".copy-status")) status.textContent = "";
    byId("response").scrollTop = 0;
    byId("count").textContent = rows.length + (rows.length === 1 ? " result" : " results") + " for " + request.name;
    results.replaceChildren(...rows.map(listRow));
    empty.hidden = rows.length > 0;
    if (!rows.length) {
        empty.querySelector("p").textContent = "No matching work in " + course.selectedOptions[0].text + ". Try a longer date range.";
    }
    note.hidden = !response.counts?.missing;
    note.textContent = note.hidden ? "" : "Missing work stays on the list even outside the selected dates.";
    byId("json-panel").hidden = !json;
    byId("list-panel").hidden = json;
}

for (const button of questions.querySelectorAll("button")) {
    button.addEventListener("click", () => chooseQuestion(button.value));
}
for (const button of views.querySelectorAll("button")) {
    button.addEventListener("click", () => {
        json = button.id === "json-view";
        byId("list-view").setAttribute("aria-pressed", String(!json));
        byId("json-view").setAttribute("aria-pressed", String(json));
        render();
    });
}

document.querySelector(".filters").addEventListener("change", () => {
    if (question === "due") courseFilter = course.value;
    if (question === "modules") moduleCourse = course.value;
    render();
});
empty.querySelector("button").addEventListener("click", () => {
    courseFilter = "";
    ahead.value = "7";
    includeAll.checked = false;
    chooseQuestion("due");
    course.focus();
});

chooseQuestion("due");
document.querySelector(".answer").hidden = false;
document.querySelector(".fallback").hidden = true;
questions.dataset.ready = "true";
