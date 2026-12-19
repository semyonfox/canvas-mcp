import { redactSecrets } from "./redact.js";

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;

export type LogLevel = keyof typeof LEVELS;

export function formatLogLine(level: LogLevel, event: Record<string, unknown>): string {
    return redactSecrets(JSON.stringify({ level, ...event }));
}

export function writeLog(level: LogLevel, event: Record<string, unknown>, minimum: LogLevel): void {
    if (LEVELS[level] < LEVELS[minimum]) return;
    console.error(formatLogLine(level, event));
}
