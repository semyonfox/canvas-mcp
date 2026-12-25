import type { CanvasClient } from "../../src/canvas/client.js";
import type { ToolDef } from "../../src/tools/types.js";

export function toolFinder(tools: ToolDef[]) {
    return (name: string): ToolDef => {
        const tool = tools.find((entry) => entry.name === name);
        if (!tool) throw new Error(`tool ${name} not registered`);
        return tool;
    };
}

export function fakeCanvas(overrides: Partial<CanvasClient>): CanvasClient {
    return overrides as unknown as CanvasClient;
}
