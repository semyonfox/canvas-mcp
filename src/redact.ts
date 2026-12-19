const TOKEN = /\b\d+~[A-Za-z0-9_-]{8,}\b/g;
const SECRET_QUERY = /((?:access_token|verifier|refresh_token|client_secret)=)[^&\s"']+/gi;
const BEARER = /(bearer\s+)(?:\d+~[A-Za-z0-9_-]{8,}|[^\s"'\\,;}\]]{20,})/gi;

export function redactSecrets(text: string): string {
    return text.replace(TOKEN, "[redacted]").replace(SECRET_QUERY, "$1[redacted]").replace(BEARER, "$1[redacted]");
}
