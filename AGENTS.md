# AGENTS.md

Project-level agent guide. This repo is harness-agnostic: everything an
agent needs lives in `.agents/` (rules + project memory) or `docs/`.

| Path | Holds |
|------|-------|
| `.agents/rules/` | Coding rules. See `.agents/README.md` for the index. |
| `.agents/memories.md` | Project-specific constraints and past decisions. |
| `docs/` | Human-facing docs: philosophy, pack format, research. |
| `docs/purpose.md`, `docs/features/` | What Baka is for and one document per feature. These files are the only source: edit them by hand, in the same change as the code. `pnpm check:docs` (run by the pre-push hook) fails on a named file or symbol that is gone, and on a typed `Status:` line (a feature's status is counted from its specs, never typed). |
| `.mcp.json` | MCP server registration (`baka`), read by MCP-aware hosts. |

## Proactive Memory Capture

The agent drives capture proactively. It must:

1. After any rule violation (e.g. re-introducing a forbidden pattern,
   reverting a refactor) — write a dated note to `.agents/memories.md`
   under `## Active Constraints`.

2. After a non-obvious WHY surfaces in conversation (e.g. a design
   decision explained) — write a dated note to `.agents/memories.md`
   under `## Past Decisions`.

3. After discovering the user repeatedly has to correct the same thing —
   promote it to a rule under `.agents/rules/<name>.md`.

Frustration is the FAILURE signal, not the trigger: capture during the
session, not after the user complains.

NO BACKWARDS COMPATIBILITY, EVER: never keep legacy code, old versions, compatibility shims, fallbacks for old clients or migration paths for old installs. Delete legacy code instead of preserving it.

## Architecture map (Nagare)

This repo is scanned by `nagare` (on PATH after install). The graph is the compiler — do not invent callers or files.

- Workbench: `nagare` (http://127.0.0.1:4141)
- Overview: `nagare scan`
- One symbol + its file: `nagare inspect <name-or-id> --json`
- Saved flows: `nagare flows` and `nagare flow <name-or-id> --json`
- Architecture issues: `nagare issues`
- Commands: `nagare help`

Ask Nagare before grepping architecture. Then edit the symbol's file. Do not load `nagare scan --json` into context.
If this host can render MCP Apps, `nagare mcp` exposes inspect and flow tools that embed the same view in the thread.
