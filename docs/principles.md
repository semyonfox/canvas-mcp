# Principles

Ranked. The higher rank wins on conflict. Semyon went through every entry on 2026-12-29. He left P6 to the agent's judgement, so it is a draft. The ranking is proposed.
Evidence is references only, because the decision eval feeds this file to the model and a described outcome would leak answers.

## P1. A request acts only as the account whose credentials came with it, and unsafe setups stop the server
Status: confirmed
Rejects: falling back to a default account, or documenting a dangerous combination and trusting people to avoid it
Because: a Canvas token carries everything its owner can do, so one wrong setting hands over grades, messages and submissions
Trades away: convenient mixed setups, and servers that start with a questionable config
Evidence: #32, #44, #64, docs/adr/0001-stateless-http.md
Enforced by: `tests/config.test.ts` and `tests/http.test.ts` cover the existing cases, judgement for new ones

## P2. Reading leaves Canvas as it was, and the person decides how far writing goes
Status: confirmed
Rejects: writes that are on without being asked for, small side effects from a read, or holding back someone who turned writing on
Because: the account is a student's real coursework, and it is theirs to change
Applies to: the server starts read-only. A setting chooses how much may change, and everything inside that choice works without extra obstacles. The assistant asks first only before submitting work, starting a quiz or sending a message, because those can't be taken back
Trades away: a setup step for people who want writes
Evidence: #25, #28, #50, #53, #74, Semyon 2026-12-29 and 2026-12-30
Enforced by: `tests/server.test.ts` for mutating methods, judgement for side effects inside a GET

## P3. When it is unclear whether a change landed, say so, name the next check, and never repeat it automatically
Status: confirmed
Rejects: a generic error, an optimistic success, or an automatic retry of every failure
Because: a submission or message sent twice can't be taken back, and a false failure makes a student submit again
Applies to: the message suggests the tool to call next to find out. A request Canvas refused before running it is safe to send again
Trades away: some failures are left to the person, and messages get longer
Evidence: #28, #30, #36, #47, #49, docs/adr/0002-canvas-file-uploads.md, Semyon 2026-12-29
Enforced by: client tests for retries, judgement for wording

## P4. Get the student everything their own login can open, and stop at a real lock
Status: confirmed
Rejects: giving up at Canvas's first refusal, and also guessing IDs or working around a lock
Because: courses often hide a tab while the material behind it is still open to the student
Trades away: more requests to Canvas, and results that may be incomplete and must say so
Evidence: #58, #59, #63
Enforced by: judgement

## P5. One server for students and teachers, where simplifying one person's view costs nobody else a function
Status: confirmed
Rejects: separate builds, a deployment that serves only one group, or deleting tools that seem redundant
Because: a TA is often a student too, and existing prompts and allowlists depend on tool names
Trades away: a larger codebase, and older names to keep working
Evidence: dca93fa, a01d9e7, #59, #62, #64
Enforced by: `tests/tool-overlap.test.ts` checks that older names have a listed replacement, judgement for the rest

## P6. Pass on Canvas's own answer for that student, and work things out only when Canvas gives none
Status: draft
Rejects: adding our own reading on top of an answer Canvas already gives, or hiding work when Canvas's flags disagree
Because: this is a layer between an assistant and Canvas, and a wrong guess about a deadline costs marks
Applies to: a date for one student beats the class date. When flags conflict, show them and keep owed work visible. When a result has to be worked out, follow Canvas's own rule and say it was worked out
Trades away: some convenience, and rules that need updating when Canvas changes
Evidence: #39, #50, #51, #67, Semyon 2026-12-29
Enforced by: judgement (fixture tests cover known combinations)

## P7. Treat the model's context as the budget, and measure before and after changing it
Status: confirmed
Rejects: exposing every endpoint and field because a caller might want it
Because: near-identical tools make models pick wrongly, and every response is paid for in tokens
Trades away: raw Canvas responses, and time spent on measurement
Evidence: #35, #38, #59, #60
Enforced by: `tests/tool-overlap.test.ts` and `scripts/check-file-size.mjs`, `scripts/tool-choice.mjs` is run by hand

## P8. For friends using a shared server, pick the setup they will manage and warn them plainly about the risk
Status: confirmed for now, friends only
Rejects: the strictest setup when it needs extra software or leaves out what they came for
Because: most of them have no server of their own and will give up on a long setup
Applies to: opening a shared server to anyone else is a new decision for Semyon
Trades away: tokens pass through the host, and safety depends partly on people reading a warning
Evidence: #64, Semyon 2026-12-29
Enforced by: judgement

## P9. Credit every project whose code is used here
Status: confirmed
Rejects: reusing or porting code without a credit, or a new credit for every idea that came from somewhere else
Because: the project was built from community servers and their authors deserve the credit
Applies to: copied and adapted code, along with the notice its licence asks for. Credits already in `ATTRIBUTION.md` stay
Trades away: a licence check each time code is reused
Evidence: 101d247, #28, ATTRIBUTION.md, Semyon 2026-12-29
Enforced by: judgement
