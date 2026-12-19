import { describe, expect, it, vi } from "vitest";
import { formatLogLine, writeLog } from "../src/log.js";

describe("logs", () => {
    it("redacts Canvas tokens before a line is written", () => {
        const line = formatLogLine("error", {
            msg: "MCP request failed",
            error: "rejected token 1234~abcdefghijKLMNOP and access_token=1234~abcdefghijKLMNOP",
        });
        expect(line).toContain("MCP request failed");
        expect(line).toContain("[redacted]");
        expect(line).not.toContain("abcdefghijKLMNOP");
    });

    it("keeps a line valid JSON when it redacts a bearer token", () => {
        const line = formatLogLine("error", { error: "sent Bearer abcdefghijklmnopqrstuvwxyz", status: 401 });
        expect(JSON.parse(line)).toMatchObject({ error: "sent Bearer [redacted]", status: 401 });
    });

    it("drops lines below the configured level", () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        writeLog("info", { msg: "ready", token: "1234~abcdefghijKLMNOP" }, "warn");
        expect(error).not.toHaveBeenCalled();
        writeLog("error", { msg: "failed", error: "1234~abcdefghijKLMNOP" }, "warn");
        expect(String(error.mock.calls[0]?.[0])).not.toContain("abcdefghijKLMNOP");
        error.mockRestore();
    });
});
