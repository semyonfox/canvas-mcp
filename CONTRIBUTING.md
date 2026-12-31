# Contributing

Canvas MCP is a v2 MCP server. Keep additions small, testable and faithful to the Canvas REST API.

## Add a tool

Copy a neighbouring entry in the right `src/tools/<domain>.ts` file (submitting work is in `submit-assignment.ts` and the quiz status list is in `my-quizzes.ts`) and add a mocked-client test in `tests/tools/<domain>.test.ts` that asserts the Canvas path, the query or body shape and the result. Then add the name to its section in `TOOL_MANIFEST.md`, update the counts and run `pnpm check`, which CI also runs. The counts are the total, read and write numbers near the top of `TOOL_MANIFEST.md` and in three README sentences ("registers its N read tools", "register the N tools" and "lists all N tools").

A new domain needs `src/tools/<domain>.ts` exporting `<domain>Tools`, a `...<domain>Tools,` line in `src/tools/index.ts` and the module count in `TOOL_MANIFEST.md` raised by one.

The "tool registry contract" tests in `tests/server.test.ts` fail if a tool breaks the `canvas_<verb>_<noun>` naming, has no test, is missing from the manifest or the README counts, or takes a Canvas ID that cannot hold a 64-bit decimal string.

- Use `canvasId` for Canvas resource IDs and plain numbers for genuinely numeric fields such as `per_page`, scores or byte sizes.
- Return JSON with `jsonResult(value)` so clients get both `structuredContent` and a text fallback.
- Name a tool `canvas_delete_*`, `canvas_bulk_delete_*` or `canvas_revert_*` if it loses data. `src/server.ts` marks those destructive by name so clients ask first.
- Give a tool that changes Canvas a `writes` level, or it does not compile. Use `personal` if only the user sees or is affected by the change, `coursework` if other people see it or it counts, and `teaching` for grading, course content and admin. If that depends on the arguments, use a rule with the lowest level as `from` and a `level` function, and have it answer `teaching` when it cannot tell. Then add the tool to "Write levels" in the manifest and update the counts there and in the README table.
- Set `checkWith` on a tool that changes Canvas to the read tool that shows whether the change went through. When Canvas fails partway, the error tells the assistant to call it before retrying. Leave it out if no tool can answer.
- Set `staff: true` on a tool that needs teacher, TA or admin rights, and `replacedBy` on an older name you are keeping for existing users. Student mode, the default, leaves out both, and teacher mode only the older names. If a student might be able to use a tool in some course, leave `staff` off. An older name's replacement must take the same inputs and return the same information. Both go in "What a client sees" in the manifest.
- Before adding a tool, check whether an existing one already sends the same request. `tests/tool-overlap.test.ts` fails when two listed tools do, and its `REVIEWED` list is for the few that should.
- If a tool has unusual semantics, give its entry an explicit `title` or MCP annotations and cover them in a server-level test.

## Check tool choice

When changing names, descriptions or which tools are listed, measure the model's first pick before and after. The requests and accepted tools are in [requests.json](scripts/tool-choice/requests.json) for students and [teacher.json](scripts/tool-choice/teacher.json) for teachers.

```bash
pnpm build
node scripts/tool-choice.mjs prompt --teacher --writes --seed 1 > prompt.txt
# give only prompt.txt to the model in a fresh conversation and save its reply
node scripts/tool-choice.mjs score --teacher --writes reply.txt
```

For G1, run seeds 1, 2 and 3 with writes on for each role. Omit `--teacher` from both commands for students. The seed shuffles the requests but keeps their numbers, so scoring needs no seed. Omit `--writes` from both commands for a separate read-only check, which skips requests that need a write.

## Read-only default

Only tools without a `writes` level are registered until `CANVAS_ENABLE_WRITES` allows more, and only `canvas_get_*` and `canvas_list_*` names may leave the level out. So name anything that changes Canvas state (including marking something read) with a verb such as `create`, `update` or `mark`. `tests/server.test.ts` runs every get and list handler with empty arguments and fails if one calls a mutating client method or never reaches Canvas.

## File size limit

`pnpm install` points git at `.githooks/`, whose pre-commit hook blocks staged files over 5,000 tokens (bytes / 4) so an agent can read any file whole. Lockfiles, binaries, generated and vendored files are skipped. `pnpm check` runs the same check over every tracked file. There is no exception list, so split a file that reaches the limit.

## Source comments

Keep short comments that explain a local decision. Put longer decisions in
`docs/adr/` and leave an `ADR-NNNN` pointer where it helps.

`pnpm check` compares the comment counts in first-party TypeScript and
JavaScript with `scripts/comment-baseline.json`. Run
`node scripts/check-comments.mjs --update` when a count changes. Review that
diff alongside the source and include any deliberate increase in the same PR.

## Live verification

`scripts/verify-tools.mjs` is a read-only smoke test against a real Canvas tenant. It covers selected handlers, not every tool, and never mutates.

```bash
pnpm build
CANVAS_API_TOKEN=... CANVAS_DOMAIN=... node scripts/verify-tools.mjs
```

Use a disposable least-privilege token. Its output can contain course and user data, so do not publish it.

## Transport changes

Preserve the stateless legacy mode unless a deliberate compatibility decision is documented and tested. Do not weaken the deployment defaults (`MCP_ALLOWED_HOSTS` for non-loopback listeners, explicit `MCP_ALLOWED_ORIGINS`, and `CANVAS_ALLOW_REQUEST_CREDENTIALS` gated on an allowed Canvas domain). `tests/config.test.ts` and `tests/http.test.ts` cover them.

## Releasing

Bump `version` in `package.json` and `SERVER_VERSION` in `src/server.ts` together (a test fails if they differ), merge, then push a tag such as `v0.3.2` on that commit. The release workflow checks the tag matches, runs `pnpm check`, attaches the packed tarball to a GitHub release and publishes to npm through trusted publishing, so no npm token is stored in the repository. The npm package's trusted publisher must name this repository and `release.yml`.

The GitHub release is created before the npm publish. If the publish fails, delete that release (keep the tag) before re-running the workflow, or it stops at the release step.
