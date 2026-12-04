---
name: delete-comment
description: Use when asked to audit, prune or delete code comments in Canvas MCP. Keep local decisions and update the per-file comment counts.
---

# Delete comments

1. Review the repository's own source, scripts and tests. Leave generated
   files, vendored code, fixtures and migrations alone. Preserve licence and
   community attribution comments, shebangs and tool directives.
2. Delete comments that repeat the code or describe behaviour that no longer
   exists. Delete comments excusing a workaround and, when authorised, file a
   follow-up issue for each real problem. Group trivial follow-ups.
3. Keep a decision inline if it fits in one or two lines and matters only
   there. Move longer or cross-file reasoning to an existing ADR or a new one
   in `docs/adr/`. Leave a one-line `ADR-NNNN` pointer where it helps.
4. Run `node scripts/check-comments.mjs --update` and review the diff in
   `scripts/comment-baseline.json`. Remove unused counts. New files start at
   zero. Each deliberate count increase belongs in the same PR as the comment
   it permits. Review new comments even when another deletion offsets them.
5. Run `pnpm check` and report the counts by category, source lines shed and
   remaining decision comments. Use the mocked tests for this workflow.
