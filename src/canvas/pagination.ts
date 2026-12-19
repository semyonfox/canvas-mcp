const SECRET_QUERY_KEYS = ["access_token", "verifier", "refresh_token", "client_secret"];

export function parseNextLink(header: string | null): string | null {
    if (!header) return null;
    for (const part of header.split(",")) {
        const url = /<([^>]+)>/.exec(part)?.[1];
        if (!url) continue;
        const rel = /(?:^|;)\s*rel\s*=\s*(?:"([^"]+)"|([^";,\s]+))/i.exec(part);
        const value = (rel?.[1] ?? rel?.[2] ?? "").toLowerCase();
        if (value.split(/\s+/).includes("next")) return url;
    }
    return null;
}

export function canonicalCanvasUrl(raw: string, base: string): URL | null {
    try {
        const url = new URL(raw, base);
        for (const key of SECRET_QUERY_KEYS) url.searchParams.delete(key);
        url.hash = "";
        return url;
    } catch {
        return null;
    }
}

export function pageIdentity(url: URL): string {
    const params = [...url.searchParams.entries()].sort((left, right) => {
        if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
        if (left[1] === right[1]) return 0;
        return left[1] < right[1] ? -1 : 1;
    });
    const query = new URLSearchParams(params).toString();
    return `${url.origin}${url.pathname}${query ? `?${query}` : ""}`;
}
