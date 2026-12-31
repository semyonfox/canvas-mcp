// measures how well a model picks tools from the list clients receive. Needs `pnpm build`
//   node scripts/tool-choice.mjs prompt [--teacher] [--writes] [--seed N]    prints a prompt for any model
//   node scripts/tool-choice.mjs score [--teacher] [--writes] <answers.txt>  scores the reply and the list size
import { readFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createCanvasMcpServer } from "../dist/server.js";

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(name);
const mode = flag("--teacher") ? "teacher" : "student";
const seed = flag("--seed") ? Number(rest[rest.indexOf("--seed") + 1]) : 1;
const requestFile = mode === "teacher" ? "teacher.json" : "requests.json";

async function listTools() {
    const handler = createMcpHandler(() => createCanvasMcpServer(() => {
        throw new Error("listing never calls Canvas");
    }, { mode, writes: flag("--writes") ? "teaching" : "off" }));
    const client = new Client({ name: "tool-choice", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://mcp.test/mcp"), {
        fetch: (input, init) => handler.fetch(new Request(input, init)),
    }));
    const { tools } = await client.listTools();
    await client.close();
    await handler.close();
    return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

// same seed, same order, so two versions of the list are compared on equal prompts
function shuffled(items) {
    let state = seed;
    const keyed = items.map((item) => {
        state = (state * 48271) % 2147483647;
        return [state, item];
    });
    return keyed.sort(([a], [b]) => a - b).map(([, item]) => item);
}

const tools = await listTools();
const cases = JSON.parse(readFileSync(new URL(`./tool-choice/${requestFile}`, import.meta.url), "utf8"));
const requests = flag("--writes") ? cases : cases.filter(({ accept }) => tools.some(({ name }) => accept.includes(name)));
if (command === "prompt") {
    const id = mode === "teacher" ? "id" : "course, assignment, page, file or topic id";
    const asks = shuffled(requests.map((request, index) => `${index}: ${request.ask}`));
    console.log(`You are an assistant connected to a Canvas server with the tools below. For each ${mode} request, name the one tool you would call first to answer it. Requests are separate conversations. Any ${id} a tool needs is already known. Do not run anything. Reply with one line per request, "<number> <tool name>", and nothing else.

TOOLS
${tools.map((tool) => JSON.stringify(tool)).join("\n")}

REQUESTS
${asks.join("\n")}`);
} else if (command === "score") {
    const file = rest.find((arg) => !arg.startsWith("--"));
    const picks = new Map([...readFileSync(file, "utf8").matchAll(/^\s*(\d+)[:.]?\s+`?(canvas_\w+)/gm)].map((m) => [Number(m[1]), m[2]]));
    const misses = requests.flatMap(({ ask, accept }, index) =>
        accept.includes(picks.get(index)) ? [] : [`  ${ask}\n    picked ${picks.get(index) ?? "nothing"}, wanted ${accept.join(" or ")}`]);
    // same bytes / 4 estimate as check-file-size.mjs
    const tokens = Math.round(Buffer.byteLength(JSON.stringify(tools)) / 4);
    console.log(`${requests.length - misses.length}/${requests.length} right, ${tools.length} tools, about ${tokens} tokens`);
    if (misses.length > 0) console.log(misses.join("\n"));
} else {
    console.error("usage: node scripts/tool-choice.mjs prompt|score [--teacher] [--writes] [--seed N | answers.txt]");
    process.exitCode = 1;
}
