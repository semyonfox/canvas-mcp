import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { allowsWrites, type WriteSetting } from "./write-levels.js";

const modeSchema = z.enum(["student", "teacher"]);

const writesSchema = z.enum(["false", "personal", "coursework", "teaching"]);

const envSchema = z.object({
    CANVAS_API_TOKEN: z.string().optional(),
    CANVAS_DOMAIN: z.string().optional(),
    CANVAS_ALLOWED_DOMAINS: z.string().optional(),
    CANVAS_ALLOW_REQUEST_CREDENTIALS: z.enum(["true", "false"]).optional(),
    CANVAS_UPLOAD_ROOTS: z.string().optional(),
    CANVAS_ENABLE_WRITES: z.enum(["true", ...writesSchema.options]).default("false"),
    CANVAS_MODE: modeSchema.default("student"),
    HOST: z.string().optional(),
    MCP_ALLOWED_HOSTS: z.string().optional(),
    MCP_ALLOWED_ORIGINS: z.string().optional(),
    PORT: z
        .string()
        .optional()
        .transform((value) => (value ? Number(value) : 3001))
        .pipe(z.number().int().positive().max(65535)),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type CanvasMode = z.infer<typeof modeSchema>;

/** the mode one caller asked for with ?mode= on the MCP address, or the server's own when they didn't */
export function requestedMode(url: URL, fallback: CanvasMode): CanvasMode {
    const asked = url.searchParams.getAll("mode");
    if (asked.length === 0) return fallback;
    const mode = modeSchema.safeParse(asked.length === 1 ? asked[0] : undefined);
    if (mode.success) return mode.data;
    throw new Error("The mode in this server's address is not one it knows. End the address with ?mode=student or ?mode=teacher, once and in lowercase, then reconnect.");
}

/** the writes one caller asked for with ?writes= on the MCP address, which may only narrow what the owner allows */
export function requestedWrites(url: URL, limit: WriteSetting): WriteSetting {
    const asked = url.searchParams.getAll("writes");
    if (asked.length === 0) return limit;
    const parsed = writesSchema.safeParse(asked.length === 1 ? asked[0] : undefined);
    if (!parsed.success) {
        throw new Error("The writes setting in this server's address is not one it knows. Use writes=false, writes=personal, writes=coursework or writes=teaching, once and in lowercase, then reconnect.");
    }
    const writes = parsed.data === "false" ? "off" : parsed.data;
    if (allowsWrites(limit, writes)) return writes;
    throw new Error(`The address asks for writes=${writes}, but whoever runs this server ${limit === "off" ? "keeps it read-only" : `allows writes only up to ${limit}`}. Take writes= off the address to get what the server allows, then reconnect.`);
}

export interface Config {
    canvasApiToken: string | undefined;
    canvasDomain: string | undefined;
    allowedCanvasDomains: readonly string[];
    allowRequestCredentials: boolean;
    uploadRoots: readonly string[];
    writes: WriteSetting;
    mode: CanvasMode;
    host: string;
    allowedHosts: readonly string[];
    allowedOrigins: readonly string[];
    port: number;
    logLevel: "debug" | "info" | "warn" | "error";
}

interface CanvasCredentials {
    domain: string;
    token: string;
}

export class CanvasCredentialsError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CanvasCredentialsError";
    }
}

function optionalText(value: string | undefined): string | undefined {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
}

function splitList(value: string | undefined): string[] {
    return (value ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
}

// the client interpolates this value into HTTPS URLs, so return only the host and optional port
export function normaliseCanvasDomain(raw: string): string {
    const value = raw.trim();
    if (!value) throw new Error("Canvas domain must not be empty.");

    let url: URL;
    try {
        url = new URL(value.includes("://") ? value : `https://${value}`);
    } catch {
        throw new Error("Canvas domain is not a valid hostname.");
    }
    if (url.protocol !== "https:") {
        throw new Error("Canvas domain must use HTTPS.");
    }
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
        throw new Error("Canvas domain must be a hostname only, without credentials, path, query, or fragment.");
    }

    const host = url.host.toLowerCase().replace(/\.$/, "");
    if (!host) throw new Error("Canvas domain must include a hostname.");
    return host;
}

function normaliseOrigin(raw: string): string {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("MCP_ALLOWED_ORIGINS entries must be HTTP(S) origins.");
    }
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
        throw new Error("MCP_ALLOWED_ORIGINS entries must be origins only, without credentials, path, query, or fragment.");
    }
    return url.origin;
}

function normaliseHost(raw: string): string {
    const value = raw.trim().toLowerCase();
    if (!value || value.includes("://") || value.includes("/") || value.includes("@")) {
        throw new Error("MCP_ALLOWED_HOSTS entries must be hostnames without a scheme, path, port, or credentials.");
    }
    let url: URL;
    try {
        url = new URL(`http://${value}`);
    } catch {
        throw new Error("MCP_ALLOWED_HOSTS entries must be valid hostnames without a scheme, path, port, or credentials.");
    }
    if (url.port || url.hostname !== value || url.search || url.hash) {
        throw new Error("MCP_ALLOWED_HOSTS entries must be hostnames without a scheme, path, port, or credentials.");
    }
    return url.hostname;
}

function isLoopbackHost(host: string): boolean {
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function parseEnv(env: Record<string, string | undefined>): z.infer<typeof envSchema> {
    const parsed = envSchema.safeParse(env);
    if (parsed.success) return parsed.data;
    // name the variable instead of printing zod's issue list. Values are left out in case one is a secret
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid environment. ${issues.join("; ")}`);
}

// true is from before there were levels and still means every write tool
function writeSetting(value: z.infer<typeof envSchema>["CANVAS_ENABLE_WRITES"]): WriteSetting {
    if (value === "true") return "teaching";
    return value === "false" ? "off" : value;
}

function configDomain(variable: string, raw: string): string {
    try {
        return normaliseCanvasDomain(raw);
    } catch (error) {
        const detail = error instanceof Error ? error.message : "Invalid domain.";
        throw new Error(`${variable}: ${detail} Use the hostname only, such as your-school.instructure.com.`);
    }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
    const parsed = parseEnv(env);
    const canvasApiToken = optionalText(parsed.CANVAS_API_TOKEN);
    const rawCanvasDomain = optionalText(parsed.CANVAS_DOMAIN);
    const canvasDomain = rawCanvasDomain ? configDomain("CANVAS_DOMAIN", rawCanvasDomain) : undefined;

    if (Boolean(canvasApiToken) !== Boolean(canvasDomain)) {
        const missing = canvasApiToken ? "CANVAS_DOMAIN" : "CANVAS_API_TOKEN";
        throw new Error(`CANVAS_API_TOKEN and CANVAS_DOMAIN must be configured together. ${missing} is not set.`);
    }

    const allowedCanvasDomains = new Set(
        splitList(parsed.CANVAS_ALLOWED_DOMAINS).map((domain) => configDomain("CANVAS_ALLOWED_DOMAINS", domain)),
    );

    const allowRequestCredentials = parsed.CANVAS_ALLOW_REQUEST_CREDENTIALS === "true";
    // a shared instance must never fall back to the deployer's own account for callers without headers
    if (allowRequestCredentials && canvasApiToken) {
        throw new Error(
            "CANVAS_API_TOKEN cannot be combined with CANVAS_ALLOW_REQUEST_CREDENTIALS=true, or callers without headers would act as the server's Canvas account.",
        );
    }
    if (allowRequestCredentials && allowedCanvasDomains.size === 0) {
        throw new Error(
            "CANVAS_ALLOW_REQUEST_CREDENTIALS=true requires CANVAS_ALLOWED_DOMAINS to prevent arbitrary outbound requests.",
        );
    }

    const uploadRoots = splitList(parsed.CANVAS_UPLOAD_ROOTS).map((root) => {
        if (!isAbsolute(root)) throw new Error("CANVAS_UPLOAD_ROOTS entries must be absolute directory paths.");
        return resolve(root);
    });

    const host = optionalText(parsed.HOST) ?? "127.0.0.1";
    const allowedHosts = splitList(parsed.MCP_ALLOWED_HOSTS).map(normaliseHost);
    if (!isLoopbackHost(host) && allowedHosts.length === 0) {
        throw new Error("MCP_ALLOWED_HOSTS is required when HOST is not a loopback address.");
    }

    const allowedOrigins = splitList(parsed.MCP_ALLOWED_ORIGINS).map(normaliseOrigin);

    return {
        canvasApiToken,
        canvasDomain,
        allowedCanvasDomains: [...allowedCanvasDomains],
        allowRequestCredentials,
        uploadRoots,
        writes: writeSetting(parsed.CANVAS_ENABLE_WRITES),
        mode: parsed.CANVAS_MODE,
        host,
        allowedHosts,
        allowedOrigins,
        port: parsed.PORT,
        logLevel: parsed.LOG_LEVEL,
    };
}

// ADR-0001
// keep header and environment credentials paired so callers cannot redirect a fallback token
export function resolveCanvasCredentials(headers: Headers | undefined, cfg: Config): CanvasCredentials {
    const requestToken = optionalText(headers?.get("x-canvas-token") ?? undefined);
    const requestDomainRaw = optionalText(headers?.get("x-canvas-domain") ?? undefined);

    if (requestToken || requestDomainRaw) {
        if (!cfg.allowRequestCredentials) {
            throw new CanvasCredentialsError(
                "Request-scoped Canvas credentials are disabled. Configure CANVAS_API_TOKEN and CANVAS_DOMAIN, or explicitly enable a domain allowlist.",
            );
        }
        if (!requestToken || !requestDomainRaw) {
            throw new CanvasCredentialsError(
                "Send X-Canvas-Token and X-Canvas-Domain together when using request-scoped Canvas credentials.",
            );
        }

        let domain: string;
        try {
            domain = normaliseCanvasDomain(requestDomainRaw);
        } catch (error) {
            const detail = error instanceof Error ? error.message : "Invalid domain.";
            throw new CanvasCredentialsError(detail);
        }
        if (!cfg.allowedCanvasDomains.includes(domain)) {
            throw new CanvasCredentialsError("X-Canvas-Domain is not in CANVAS_ALLOWED_DOMAINS.");
        }
        return { domain, token: requestToken };
    }

    if (cfg.canvasApiToken && cfg.canvasDomain) {
        return { domain: cfg.canvasDomain, token: cfg.canvasApiToken };
    }

    throw new CanvasCredentialsError(
        "Canvas credentials missing. Configure CANVAS_API_TOKEN and CANVAS_DOMAIN, or explicitly enable request-scoped credentials.",
    );
}
