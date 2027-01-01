# Goals
Aim: Students can ask an assistant what they owe, what feedback they got and what is in their course, and get a right answer from their own Canvas account without risking it.

Semyon confirmed the numbered goals and their targets on 2026-12-30. The aim, the non-goals and any subsystem target not marked confirmed are still proposals. Agents only update `Now`. Run the commands from the repo root after `git fetch --tags`.

## G1. The assistant picks the right tool first time
Metric: student requests in `scripts/tool-choice/requests.json` where a model's first pick is an accepted tool, over three seeds with writes on
Measure: manual: whoever changes tool names, descriptions or listing runs `scripts/tool-choice.mjs` with three seeds before and after. Each run needs a model, so it costs usage
Now: [174 of 174 for students and a first score of 170 of 174 for teachers](../scripts/tool-choice/results.md) with GPT-6 Luna at medium effort, writes on, seeds 1, 2 and 3 (2026-12-31)
Target: 173 of 174 or better on the student list, and a first score for the teacher list, by 2027-01-31
Guardrail: descriptions are not tuned to the request set without adding new requests

## G2. Real questions get an answer from Canvas
Metric: Canvas tool calls that end in an error, in Semyon's own Claude logs
Measure: manual: Semyon's agent counts them from his private logs, monthly
Now: 1 of 70 calls since 1 December, counting a call once when a resumed session copies it into a second log. It listed course files on 3 December, before 0.5.0 could look past a hidden Files tab. 0 of 11 since 0.5.0, too few to judge (2027-01-01)
Target: under 2% over 200 or more calls on 0.5.0 or later by 2027-03-31
Guardrail: a real refusal or lock is still reported as one, never as an empty success

## G3. The tool list does not grow
Metric: estimated tokens (bytes / 4) of names, descriptions and inputs that a student's client loads from the hosted server, which has writes on
Measure: `curl -s -X POST 'https://canvas-mcp.semyon.ie/mcp?mode=student' -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | sed -n 's/^data: //p' | jq -c '[.result.tools[]|{name,description,inputSchema}]' | wc -c | awk '{print int($1/4)}'`
Now: 16934 for 93 tools (2026-12-30)
Target: 17000 or less through 2027-03-31
Guardrail: G1 does not drop, and every older name still answers

## G4. Someone new can start it in minutes without cloning
Metric: seconds for the published package to start from an empty folder
Measure: `(cd "$(mktemp -d)" && time -p npx -y @semyonfox/canvas-mcp --help </dev/null) 2>&1 | awk '/^real/{print $2}'`
Now: on the server, 0.9 s once installed, 1.9 s when npx has the download but must install it, 2.4 s with nothing cached. 0.3 s of each is the server loading, the rest is npx. Not timed on a laptop (2027-01-01)
Target: 3 s cached on a normal laptop, and one friend who gets a real answer about their own courses from the README alone, by 2027-01-31
Guardrail: a new install still starts with reading tools only

## G5. Merged fixes reach the people using it
Metric: commits touching `src` on `master` that are not in the latest release
Measure: `git log "$(git describe --tags --abbrev=0 origin/master)..origin/master" --oneline -- src | wc -l`
Now: 3 since 0.5.1, all from #74 (2026-12-30)
Target: 0 within a week of any user-visible fix, checked 2027-01-31
Guardrail: publishing and deploying still wait for Semyon

## Subsystems

### src/canvas (Canvas client)
Serves: G2
Metric: most requests one client sends to Canvas at once
Measure: `grep -oP 'MAX_CONCURRENT_REQUESTS = \K\d+' src/canvas/client.ts`
Now: 4 (2026-12-30)
Target: stays at 4. With caller credentials the limit is per call, so two people can send 8

### src/tools (tool registry)
Serves: G1, G3
Metric: pairs of listed tools that send Canvas the same request and were allowed by hand
Measure: `sed -n '/const REVIEWED/,/^];/p' tests/tool-overlap.test.ts | grep -c '^    "'`
Now: 10 (2026-12-30)
Target: 10 or fewer by 2027-02-28

### src/config.ts and src/http.ts (hosted access)
Serves: G2, G4
Metric: whether a call without credentials is refused by the hosted server (1 means refused)
Measure: `curl -s -X POST https://canvas-mcp.semyon.ie/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"canvas_get_my_profile","arguments":{}}}' | grep -c 'Canvas credentials missing'`
Now: 1 (2026-12-28)
Target: always 1

### .github/workflows/release.yml (release)
Serves: G4, G5
Metric: whether npm and `package.json` on `master` name the same version
Measure: `[ "$(npm view @semyonfox/canvas-mcp version)" = "$(git show origin/master:package.json | jq -r .version)" ] && echo same || echo different`
Now: same, 0.5.1 (2026-12-30)
Target: same after every release

## Non-goals
- Promotion, registries or user growth. Universities and Canvas are wary of unsupported connectors, so it stays low-key
- Getting past locks, quiz rules or permissions, or logging in with passwords. Canvas decides what an account may do
- A login system or a stored-token service. Callers bring their own token
- Covering the whole Canvas API. A tool earns its place by answering something people ask
