# @memo-ai/opencode

OpenCode plugin for MeMo-AI.

- `index.ts` exposes a `memo_status` tool and adds an Engram handoff order to
  compaction summaries (skipped while the Engram adapter plugin is active).
- `tui.tsx` renders the theme-aware MeMo-AI wordmark in the home footer (one
  line on small terminals), a `MEMO` badge with live Engram status, a session
  sidebar block (project memory, cost, context fill, subagents), and adds a
  `MeMo-AI · About` palette command.

The plugin is installed automatically by `memo-ai install` under
`~/.config/opencode/plugins/memo-ai/`.
