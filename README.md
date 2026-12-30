# Canvas MCP

An MCP server that lets Claude or Codex read your Canvas LMS courses, deadlines, grades and feedback using your own access token.

It is for students who want to ask an assistant things like "what do I still need to hand in?" or "what feedback did I get on Lab 4?" without copying pages out of Canvas. It runs on your own machine, talks only to your institution's Canvas, and is **read-only by default**.

> **Check your institution's policy first.** This is an unofficial, community-built tool, not affiliated with or endorsed by Instructure or any university. Some institutions restrict personal access tokens or third-party tools that use them. If yours does, don't use this.

## Student or teacher

It is one server with one install. Pick the mode that fits you:

| You are | You get | Set |
| --- | --- | --- |
| A student | Every tool a student can use: deadlines, grades, feedback, files, groups, discussions, messages | nothing, or `CANVAS_MODE=student` |
| A teacher, TA or admin | Everything in student mode, plus grading, rubrics, course editing and admin | `CANVAS_MODE=teacher` |

Both modes are read-only until you [turn on writes](#turning-on-writes) and pick how far they go, and Canvas still decides what your account may do. If you study on some courses and teach on others, use teacher mode.

## What it looks like

Try three questions about made-up courses on the [demo page](https://canvas-mcp.semyon.ie/#demo). Each one shows the tool call and the answer, and you can open the JSON that came back. The demo needs no install or token and makes no Canvas requests.

Claude Code, run against fixture data rather than a real Canvas account:

```text
> What do I still need to hand in? Keep it to a short list.

  canvas_list_my_coursework

Three things are outstanding on Canvas:

- Technical Writing: Reading reflection 2 (5 pts). It's overdue: it was due 20 Oct.
  Check whether the course still accepts late work.
- Databases: Lab 5, Indexes (10 pts), due Wed 28 Oct, 23:59.
- Computer Networks: Week 7 quiz (5 pts), due Fri 30 Oct, 17:00.
```

## Quick start

You need Node.js 22 or newer. Nothing needs cloning or building.

**1. Create a Canvas token.** In Canvas, open Account, then Settings, then New Access Token under Approved Integrations. Give it a purpose such as "Canvas MCP" and an expiry date a few months out. Copy the token, because Canvas shows it once.

**2. Add the server to your client.** Replace the token and `your-school.instructure.com` with your own Canvas hostname, the part before `/courses` in your browser.

Claude Code:

```bash
claude mcp add --scope user canvas \
  -e CANVAS_API_TOKEN=your-token \
  -e CANVAS_DOMAIN=your-school.instructure.com \
  -- npx -y @semyonfox/canvas-mcp
```

Claude Desktop, in `claude_desktop_config.json` (Settings, then Developer, then Edit Config):

```json
{
  "mcpServers": {
    "canvas": {
      "command": "npx",
      "args": ["-y", "@semyonfox/canvas-mcp"],
      "env": {
        "CANVAS_API_TOKEN": "your-token",
        "CANVAS_DOMAIN": "your-school.instructure.com"
      }
    }
  }
}
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.canvas]
command = "npx"
args = ["-y", "@semyonfox/canvas-mcp"]

[mcp_servers.canvas.env]
CANVAS_API_TOKEN = "your-token"
CANVAS_DOMAIN = "your-school.instructure.com"
```

The command-line forms (`claude mcp add`, `codex mcp add`) put the token in your shell history. Editing the config file directly avoids that.

**3. Teaching, assisting or administering?** Add `CANVAS_MODE=teacher` next to the token and domain. In Claude Code that is one more line, `-e CANVAS_MODE=teacher \`. Students can skip this. On a shared server you connect to by URL, end its address with `?mode=teacher` instead.

**4. Ask something.** Restart the client and try "what's due this week?" or "show me my grades".

`npx` fetches the newest release the first time and starts it in about two seconds after that. For a faster start, install it once with `npm i -g @semyonfox/canvas-mcp` and use `canvas-mcp` as the command with no arguments. Release notes are on the [releases page](https://github.com/semyonfox/canvas-mcp/releases).

## Your token and what it can do

A Canvas personal access token is not scoped. It can do anything your account can do in Canvas, including submitting work, posting in discussions and sending messages. If you are a TA or teacher on any course, it carries those permissions too.

That is why this server only registers its 73 read tools by default, and lists the 62 a student can use. Treat the token like a password:

- give it an expiry date, and revoke it under Approved Integrations when you stop using it
- keep it in your client's config, never in a repository, screenshot or chat
- use one token per tool, so revoking one doesn't break the others

The server sends the token only to the `CANVAS_DOMAIN` you set (or, on a shared HTTP server, the `X-Canvas-Domain` host from its allowlist). It never forwards it to another host, including pagination links or file-upload storage.

## Turning on writes

Set `CANVAS_ENABLE_WRITES` in the server's environment to how far the assistant may go. Each level includes the ones above it, and everything it does is done as you.

| Value | What the assistant can change | Write tools |
| --- | --- | --- |
| `false` | Nothing. This is the default | 0 |
| `personal` | Only your own things: planner notes, your own calendar, your own files, read and done marks, notification preferences, settings and profile | 18 |
| `coursework` | Also what other people see or what counts: submissions, quiz attempts, comments, discussion posts, messages and group calendars | 28 |
| `teaching` | Also grades, rubrics, pages, modules, assignments, quizzes, announcements, course calendars and admin | 64 |
| `true` | The same as `teaching`. It is the older setting and still works | 64 |

Students usually want `personal` or `coursework`. If you teach or assist, use `teaching` with `CANVAS_MODE=teacher`, which also covers any courses you study on. The two settings do different jobs. The mode picks which tools your client is shown, and the level picks which changes are possible at all.

A tool above your level is not registered, so nothing can call it. A few tools can do both small and large things. For those, the server checks the request before it changes anything. At `personal`, for example, you can delete your own calendar event but not one on a course calendar. [The manifest](./TOOL_MANIFEST.md#write-levels) gives the level of every tool.

Only `teaching` and `true` register the 64 tools in full. Within the level you pick, the server tells the assistant to make the changes you ask for without a second confirmation. The exceptions are submitting an assignment, starting a quiz attempt and sending a message, which can't be taken back, so it asks you first. It also marks which tools delete things, so your client can ask first. Canvas permissions still apply, so a student token cannot grade.

## Being polite to Canvas

The server is built to stay well inside Canvas's rate limits:

- it runs at most four Canvas requests at once in stdio mode or per HTTP server with a configured token. With request-header credentials, the cap applies per HTTP exchange
- it pauses when Canvas reports the token's rate-limit budget is running low
- when Canvas throttles a request (403 "Rate Limit Exceeded" or 429), it backs off and retries up to three times, honouring `Retry-After` up to five seconds per retry
- reads that hit a 5xx retry twice with backoff. Writes are never resent after a 5xx, because Canvas may already have applied them. The error names the tool that can check
- list tools follow Canvas pagination, and refuse a page link that repeats or points away from your Canvas host

## Credits

Canvas MCP pulls together tool designs from fifteen community Canvas MCP servers. It would not exist without the work of Vishal Sachdev ([vishalsachdev/canvas-mcp](https://github.com/vishalsachdev/canvas-mcp)), DMontgomery40 ([mcp-canvas-lms](https://github.com/DMontgomery40/mcp-canvas-lms)), R. Huijts ([r-huijts/canvas-mcp](https://github.com/r-huijts/canvas-mcp)), mtgibbs ([canvas-lms-mcp](https://github.com/mtgibbs/canvas-lms-mcp)), ahnopologetic ([canvas-lms-mcp](https://github.com/ahnopologetic/canvas-lms-mcp)), Aryan Keluskar ([aryankeluskar/canvas-mcp](https://github.com/aryankeluskar/canvas-mcp)), a-ariff (canvas-mcp), sweeden-ttu ([canvas-lms-mcp](https://github.com/sweeden-ttu/canvas-lms-mcp)), Jon-Vii (canvas-student-mcp), Kuria Mbatia ([Canvas-MCP-server](https://github.com/Kuria-Mbatia/Canvas-MCP-server)), enkhbold470 ([mcp-server-canvas](https://github.com/enkhbold470/mcp-server-canvas)), Shashwat Mishra ([poke-canvas-mcp](https://github.com/Shashwatpog/poke-canvas-mcp)), Fireiscoolsolo ([canvas-lms-mcp-local](https://github.com/Fireiscoolsolo/canvas-lms-mcp-local)), Solvent-Duck ([canvas-reader](https://github.com/Solvent-Duck/canvas-reader)) and ckt1031 ([canvas-student-mcp](https://github.com/ckt1031/canvas-student-mcp)).

[ATTRIBUTION.md](./ATTRIBUTION.md) records which ideas came from where, along with each project's licence and copyright notice.

---

## Tools

[TOOL_MANIFEST.md](./TOOL_MANIFEST.md) lists all 137 tools. Student mode leaves out the teaching and admin ones, neither mode lists the older names of merged tools, and [the manifest](./TOOL_MANIFEST.md#what-a-client-sees) says which those are. Read tools are the ones named `canvas_get_*` and `canvas_list_*`. They cover courses, groups, assignments, a merged "my coursework" status view, submissions, grades and a grade breakdown, feedback, modules, pages, calendar and planner, announcements, discussions, files, inbox, notifications, recent changes, profile, quizzes and rubrics.

Canvas identifiers can exceed JavaScript's safe integer range, so tool schemas describe IDs as decimal strings such as `"9223372036854775807"`. Safe numeric IDs are still accepted. Unsafe numbers are rejected with an instruction to resend the original ID as text, since quoting an already rounded number cannot restore its digits. The server requests string IDs from Canvas and preserves unsafe integer tokens as strings even if Canvas returns numbers. Results come back as MCP `structuredContent` with a JSON text fallback.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `CANVAS_API_TOKEN` | none | Your Canvas access token. Set together with `CANVAS_DOMAIN`. |
| `CANVAS_DOMAIN` | none | Canvas HTTPS hostname, such as `your-school.instructure.com`. Not a URL path. |
| `CANVAS_ENABLE_WRITES` | `false` | [How far writes go](#turning-on-writes): `false`, `personal`, `coursework`, `teaching`, or `true` for all of them. Over HTTP this is the most anyone can have. |
| `CANVAS_MODE` | `student` | `teacher` lists every student tool plus the teaching and admin ones. Unlisted tools still answer when called by name. Over HTTP this is only the default. |
| `CANVAS_UPLOAD_ROOTS` | none | Comma-separated absolute directories that `file_path` uploads may read from. Unset disables server-side paths. Only matters with writes on. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. Logs go to stderr. |

Discovery and tool listing work without credentials. A tool call fails with a clear message if both are missing. An invalid value, or only one of the pair, stops the server at startup with a one-line error.

## Running over HTTP

`canvas-mcp` speaks stdio by default, which is what desktop and CLI clients expect. `canvas-mcp --http` serves MCP at `http://127.0.0.1:3001/mcp` instead, for clients that connect by URL or for a shared deployment. `GET /health` returns `{"ok":true}`.

The HTTP server targets the MCP 2026-07-28 revision and keeps a stateless compatibility path for older clients. It issues no `Mcp-Session-Id`.

Each person picks their own mode with the address they connect to. It changes the tools their client is shown and nobody else's, and Canvas still decides what their account may do.

| Address | Mode |
| --- | --- |
| `/mcp` | the server's `CANVAS_MODE`, `student` unless it was changed |
| `/mcp?mode=teacher` | teacher |
| `/mcp?mode=student` | student |

To switch, change the address in your client's settings and reconnect.

You can also hold your own connection below the server's `CANVAS_ENABLE_WRITES` with `writes=false`, `writes=personal`, `writes=coursework` or `writes=teaching`. For example, `/mcp?mode=teacher&writes=personal` lists the teaching tools that read and changes only your own things. Asking for more than the server allows gets a 400 with the reason.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Network interface to listen on. |
| `PORT` | `3001` | HTTP port. |
| `MCP_ALLOWED_HOSTS` | required for non-loopback `HOST` | Comma-separated hostnames accepted in the `Host` header. |
| `MCP_ALLOWED_ORIGINS` | none | Comma-separated exact HTTP(S) browser origins allowed by CORS. No wildcards. |
| `CANVAS_ALLOW_REQUEST_CREDENTIALS` | `false` | `true` accepts `X-Canvas-Token` and `X-Canvas-Domain` headers per request. |
| `CANVAS_ALLOWED_DOMAINS` | none | Required with request credentials. Comma-separated Canvas hostnames the headers may select. |

With request credentials on, a client must send both headers on every Canvas tool call. Partial headers fail, a call without headers fails, and a domain outside `CANVAS_ALLOWED_DOMAINS` is rejected.

The two modes are exclusive. The server refuses to start with `CANVAS_API_TOKEN` and `CANVAS_ALLOW_REQUEST_CREDENTIALS=true` together, so a shared instance can never fall back to the deployer's own Canvas account.

Any request with an `Origin` header outside `MCP_ALLOWED_ORIGINS` gets a 403, so browser-based clients need their origin listed. This is not authentication. The HTTP server has no client authentication of its own, so put any non-local deployment behind TLS and an authenticated reverse proxy or a private network.

### Docker

```bash
docker build -t canvas-mcp:latest .
docker run --rm \
  --name canvas-mcp \
  -p 127.0.0.1:3001:3001 \
  -e HOST=0.0.0.0 \
  -e MCP_ALLOWED_HOSTS=127.0.0.1,localhost \
  -e CANVAS_API_TOKEN='…' \
  -e CANVAS_DOMAIN='your-school.instructure.com' \
  canvas-mcp:latest
```

The image runs `canvas-mcp --http`. For a reverse proxy, set `MCP_ALLOWED_HOSTS` to the public hostname it sends, and set `MCP_ALLOWED_ORIGINS` only when browser access is intended.

## Reading files

Pass a `file_id` from `canvas_list_course_files` to `canvas_get_file_text` to read a PDF, DOCX, PPTX, HTML, plain text, source or CSV file up to 25 MB. PDF pages and PowerPoint slides are numbered, with speaker notes under each slide. Scans need a text layer. Use `canvas_get_file` for the download link if the server cannot read the file.

The first call returns up to 20,000 characters. Set `max_chars` to request up to 100,000. If the result includes `next_offset`, pass it back as `offset` to continue. Each call checks access and downloads the file again, so check `updated_at` if the file might have changed.

## File uploads and submissions

Uploading to your own files needs [write level](#turning-on-writes) `personal`, submissions and comments need `coursework`, and course files need `teaching`.

`canvas_submit_assignment` with `submission_type=online_upload` runs Canvas's whole upload flow and submits in one call. `canvas_upload_file` uploads to your files, course files, or an assignment's submission files. Both take the bytes in one of two ways:

- `file_path` is read on the machine running this server, and only inside `CANVAS_UPLOAD_ROOTS`. Paths are resolved through symlinks, and hidden files and directories below a root (`.ssh`, `.config`, `.env`) are refused, so a prompt cannot turn the server into a way to send arbitrary local files to Canvas.
- `content_base64` with `filename` is sent by the client, so it works for a remote server. It suits small files, because an LLM has to emit every byte as tokens.

Both are capped at 100 MB.

For a larger file, or a large file on a remote server, call `canvas_upload_file` with `target=submission`, `filename` and `size` and no bytes. You get Canvas's signed `upload_url` and `upload_params`. The client posts the file there itself. If the response body is not the file JSON, it calls `canvas_upload_file` again with `confirm_location` set to the response's `Location` header. Then it passes the file id to `canvas_submit_assignment` as `file_ids`. The signed parameters expire after about 30 minutes and will appear in the client transcript.

Submitting again is a resubmission. Canvas records a new attempt that replaces the current one for grading and keeps earlier attempts in the history. There is no API to edit or delete a submitted file. `canvas_submit_assignment` checks the submission type, lock state, attempts left (including extra attempts and redo requests) and allowed extensions before uploading anything. Allowed extensions are checked only for a file uploaded in the same call, not for `file_ids`. `canvas_post_submission_comment` defaults to your own submission and can attach files.

`media_recording` submissions (Kaltura) are not supported.

## Troubleshooting

When the server can't start, your client shows it as failed or disconnected, and the reason is on the server's stderr. In Claude Code, `/mcp` shows the server's status, and `claude --debug` prints its stderr. Claude Desktop writes it to `mcp-server-canvas.log` in its logs folder (`~/Library/Logs/Claude` on macOS, `%APPDATA%\Claude\logs` on Windows). You can also run the same command in a terminal with the same environment to see the error directly.

- **`CANVAS_DOMAIN: Canvas domain must be a hostname only`**: use just the hostname, such as `your-school.instructure.com`, not a URL copied from the address bar.
- **`Invalid environment. CANVAS_ENABLE_WRITES: ...`**: use exactly `false`, `personal`, `coursework`, `teaching` or `true`. Other on/off settings take only `true` or `false`, and `LOG_LEVEL` takes a lowercase level.
- **`Invalid environment. CANVAS_MODE: ...`**: the mode is exactly `student` or `teacher`, in lowercase.
- **`Invalid access token`** on a tool call: the token is wrong, expired or revoked. Create a new one and update your client's config.
- **`fetch failed (ENOTFOUND ...)`** on a tool call: the domain doesn't resolve. Check it for typos.
- **`Canvas returned an HTML error page`**: the domain answers but isn't a Canvas host, such as a university homepage or login page. Use the host you see in the address bar while viewing a course.

## Developing

```bash
corepack enable     # installs the pnpm version pinned in package.json
pnpm install --frozen-lockfile
pnpm check          # file size and comment limits, tests, typecheck and build
pnpm dev            # HTTP server with reload, using your shell's environment
```

Node 26 no longer bundles corepack, so run `npm i -g corepack` first. Nothing reads `.env` automatically. Copy `.env.example` and pass it with `node --env-file=.env dist/index.js --http`. For a representative read-only check against a real Canvas tenant, build and run `node scripts/verify-tools.mjs` with `CANVAS_API_TOKEN` and `CANVAS_DOMAIN` set. Use a test token and treat its output as sensitive.

`pnpm pack` builds the same tarball the release workflow publishes. Releasing is covered in [CONTRIBUTING.md](./CONTRIBUTING.md#releasing).

See [CONTRIBUTING.md](./CONTRIBUTING.md) for conventions.

## Licence

MIT. See [LICENSE](./LICENSE), and [ATTRIBUTION.md](./ATTRIBUTION.md) for upstream notices.

Canvas is a trademark of Instructure, Inc. This project is not affiliated with or endorsed by Instructure.
