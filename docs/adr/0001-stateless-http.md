# ADR-0001. Keep HTTP exchanges stateless

Serve MCP 2026-07-28 as the primary revision and keep the SDK's stateless
compatibility mode for 2025 clients. Build a fresh MCP server for each HTTP
exchange and resolve Canvas credentials lazily for that exchange. This keeps
credentials and HTTP request state out of long-lived MCP sessions.

HTTP servers with a configured token share one Canvas client so concurrent
exchanges share its rate limit. Clients created with request-header credentials
live for one exchange.

Treat request headers and server defaults as complete credential pairs. Mixing
a caller-selected Canvas domain with a default token could send the deployer's
token to another tenant. In shared mode, a tool call without request
credentials must never fall back to the deployer's account.

The SDK validates protocol versions, request metadata and the Mcp-Method and
Mcp-Name headers. The Node HTTP server owns endpoint routing, host checks and
browser origin checks. The config and HTTP tests cover these boundaries.
