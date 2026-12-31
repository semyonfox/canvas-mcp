import type { CanvasMode } from "./config.js";
import { levelsBetween, type WriteLevel, type WriteSetting } from "./write-levels.js";

export interface AccessSettings {
    mode: CanvasMode;
    writes: WriteSetting;
    /** the most the server's owner allows, which a caller may have narrowed for their own connection */
    writesLimit: WriteSetting;
    /** where this server's users change these settings, so messages can tell them */
    settings: "environment" | "address";
}

const COVERS: Record<WriteLevel, string> = {
    personal: "personal (planner, own calendar, own files, read and done marks, settings, profile)",
    coursework: "coursework (submitting, quiz attempts, comments, discussions, messages)",
    teaching: "teaching (grading, course content, announcements, admin)",
};

function orList(items: readonly string[]): string {
    return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;
}

function raiseWrites(access: AccessSettings, levels: readonly WriteLevel[]): string {
    if (access.settings === "environment") {
        return `the user can set CANVAS_ENABLE_WRITES to ${orList(levels)} where this server is configured and restart it`;
    }
    const own = levelsBetween(access.writes, access.writesLimit).filter((level) => levels.includes(level));
    return own.length > 0
        ? `the user can end this server's address with ${orList(own.map((level) => `?mode=${access.mode}&writes=${level}`))} in their MCP settings and reconnect`
        : `whoever runs this server has to set CANVAS_ENABLE_WRITES to ${orList(levels)}`;
}

/** what to tell a caller whose arguments need more than the level that is on */
export function levelRefusal(needed: WriteLevel, access: AccessSettings): string {
    return `Nothing was changed. This needs the ${needed} write level and this connection is set to ${access.writes}. To allow it, ${raiseWrites(access, [needed])}.`;
}

function writeInstructions(access: AccessSettings): string {
    const on = levelsBetween("off", access.writes);
    const off = levelsBetween(access.writes, "teaching");
    const more = off.length > 0 ? ` To turn on more, ${raiseWrites(access, off)}.` : "";
    if (on.length === 0) {
        return `Use Canvas tools to read Canvas LMS data. This server is read-only: tools that change Canvas are not registered. The write levels are ${off.map((level) => COVERS[level]).join(", ")}, and each includes the ones before it.${more}`;
    }
    const missing = off.length > 0 ? ` Off, with their tools not registered: ${off.map((level) => COVERS[level]).join(", ")}.${more}` : "";
    const askFirst = on.includes("coursework")
        ? " The exceptions cannot be taken back: ask before submitting an assignment, starting a quiz attempt or sending a message, and show what will be sent."
        : "";
    return `Use Canvas tools to read or change Canvas LMS data. Write levels on: ${on.map((level) => COVERS[level]).join(", ")}.${missing} Writes were turned on deliberately, so make a change the user asks for without asking them to confirm it again, and make no change they did not ask for.${askFirst}`;
}

function modeInstructions(access: AccessSettings): string {
    // a narrowed connection has to keep its limit when the person rewrites the end of the address
    const keepWrites = access.writes === access.writesLimit ? "" : `&writes=${access.writes === "off" ? "false" : access.writes}`;
    const switchTo = (other: CanvasMode) => access.settings === "address"
        ? `end this server's address with ?mode=${other}${keepWrites} in their MCP settings and reconnect. That changes only their own connection`
        : `set CANVAS_MODE=${other} where this server is configured and restart it`;
    return access.mode === "teacher"
        ? `This server is in teacher mode, which lists the student, teaching and admin tools. Canvas still decides what this account may do. For the shorter student list, the user can ${switchTo("student")}.`
        : `This server is in student mode. It also has tools for teaching and administering courses, which are not listed. If the user needs them, tell them to ${switchTo("teacher")}. Every student tool stays, and Canvas still decides what their account may do.`;
}

export function serverInstructions(access: AccessSettings): string {
    return `${writeInstructions(access)} Canvas identifiers are strings to preserve 64-bit IDs. ${modeInstructions(access)}`;
}
