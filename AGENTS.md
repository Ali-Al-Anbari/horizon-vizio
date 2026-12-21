# Agent Instructions

These rules apply to every coding agent working in this repository (Claude Code, Gemini, Codex and others).

## Commits

- Commit completed, validated features and fixes autonomously. Validate first (run the relevant tests) and do not wait to be asked.
- Keep commits logical and separate: one coherent change per commit. Preserve unrelated changes in the working tree; stage only the files that belong to the commit.
- Never include AI attribution in commits: no agent or model names, no mention of AI contribution, no `Co-Authored-By` or similar AI co-author signatures, no "Generated with" lines. This also applies to any tool default that would add them.

## Push and deploy

- Never push and never deploy (no `git push`, no `wrangler deploy`, no equivalent). The repository owner does both manually.
