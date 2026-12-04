# MeMo-AI
<img width="310" height="120" alt="image" src="https://github.com/user-attachments/assets/de630f86-9a76-47b7-ab80-4911b875f9e4" />


**Memory-first orchestration for [OpenCode](https://opencode.ai).**

MeMo-AI installs and configures a small, opinionated stack: a primary orchestrator agent, optional
subagents, a persistent memory server ([Engram](https://github.com/Gentleman-Programming/engram)),
slash commands, skills and a TUI plugin that renders the MeMo-AI wordmark.

It is a single Go binary with no runtime dependencies. It edits only the OpenCode files it owns,
snapshots your configuration before changing it, and can remove everything it installed.

> [Leer en español](README.es.md)

---

## Why

Coding agents forget. They re-ask decisions, re-read the same files and lose the thread after
compaction. MeMo-AI makes memory and evidence part of the workflow instead of an afterthought:

- **Remember before asking** — recover context from Engram (`mem_context`, `mem_search`).
- **Orchestrate deliberately** — ODD: authorize, explore, classify, work inline by default and
  delegate only for a named trigger.
- **Prove before claiming done** — every completion includes a command and its result.
- **Persist what matters** — durable decisions, fixes and handoffs are saved to Engram.

## Requirements

- **OpenCode v2** in `PATH` (or `OPENCODE_BIN`).
- **Go 1.23+** only if you build from source.
- **Engram** is optional. MeMo-AI can detect it or download the latest verified release for you.
- A local model runtime (Ollama, LM Studio, vLLM) is optional. Any `provider/model` OpenCode can use works.

## Install

### From source

```sh
git clone https://github.com/luisccalderon/MeMo-AI.git
cd MeMo-AI
make build
./bin/memo-ai install
```

### With the install script

```sh
./scripts/install.sh          # builds this checkout and installs to ~/.local/bin
```

### With Go

```sh
go install github.com/luisccalderon/MeMo-AI/cmd/memo-ai@latest
memo-ai install
```

## Quick start

```sh
memo-ai                 # interactive wizard (Spanish by default)
memo-ai --lang en       # interactive wizard in English
memo-ai install --yes   # accept recommended values
memo-ai doctor          # verify the installation
memo-ai agents          # list agents, models and current configuration
```

### The interactive wizard

Menus use the arrow keys (`↑`/`↓` or `j`/`k`) and `Enter`. In multi-select lists, `Space`
toggles an item and `a` toggles all. `Ctrl+C` quits without writing anything. When stdin is not
a terminal, the wizard falls back to numbered prompts.

1. **Provider accounts.** Register every account you want to use in OpenCode first
   (`opencode auth login`, for example Anthropic and OpenAI). The wizard lists the providers that
   `opencode models` reports and can run `opencode auth login` for you before you continue.
2. **Primary agent and subagents.** Choose the primary agent, whether to enable subagents, and
   which ones.
3. **Models.** Pick a provider and then one of its models for the orchestrator. For subagents,
   choose to inherit the primary model, use one model for all, or pick one model per subagent
   (for example Claude orchestrates while OpenAI explores and writes).

**Who writes code.** When `memo-writer` is enabled, the installer denies `memo-orchestrator`
the `edit` permission (`edit`, `write`, `patch`), so every code change is delegated to
`memo-writer`. The orchestrator keeps the shell for tests, builds and git. Without
`memo-writer`, the orchestrator writes code itself.

Non-interactive examples:

```sh
# Use a local Ollama model and enable the full subagent stack
memo-ai install --yes --model ollama/qwen3:8b

# Keep it inline: no subagents, no TUI plugin
memo-ai install --yes --no-subagents --no-plugin

# Use the built-in build agent as primary, with memory only
memo-ai install --yes --agent build --model anthropic/claude-sonnet-4-5 --no-subagents
```

Then open OpenCode and run `/memo`.

## What gets installed

Everything lives under the global OpenCode config directory
(`${XDG_CONFIG_HOME:-~/.config}/opencode`):

| Path | Purpose |
| --- | --- |
| `agents/memo-*.md` | Orchestrator plus explorer, writer, reviewer and curator subagents |
| `skills/memo-*/SKILL.md` | Memory, delegation, handoff and local-model procedures |
| `commands/memo*.md` | `/memo`, `/memo-recall`, `/memo-remember`, `/memo-handoff`, `/memo-review`, `/memo-agents` |
| `plugins/memo-ai/` | TUI wordmark, `MEMO` badge, `MeMo-AI · About` and `MeMo-AI · Usage` commands, and `memo_status` tool |
| `memo-ai/state.json` | Manifest of installed files and their SHA-256 hashes |
| `memo-ai/backups/` | Configuration and file snapshots created before writes |

`opencode.json` (or `opencode.jsonc`) is merged, not replaced:

- `default_agent` and `model` point at your choices.
- `agents.<primary>.permissions` gets an ordered subagent policy.
- `mcp.servers.engram` is added when Engram is enabled.
- `experimental.subagent_depth` is set to `1` when subagents are enabled.

Existing keys, comments outside of JSONC limits, and unrelated configuration are preserved. JSONC
comments are lost when the file is rewritten, and a backup is always kept.

## Agents

| Agent | Mode | Role |
| --- | --- | --- |
| `memo-orchestrator` | primary | Memory-first default: recover, route, verify, persist. |
| `memo-explorer` | subagent | Read-only code map with `path:line` evidence. |
| `memo-writer` | subagent | One bounded implementation unit with a disjoint edit surface. |
| `memo-reviewer` | subagent | Independent read-only review, ordered by severity. |
| `memo-curator` | subagent | Consolidates durable findings in Engram. |

Subagents are optional and capped at depth 1. When disabled, the primary agent receives
`deny subagent *` and does all work inline.

## How the orchestrator works

`memo-orchestrator` runs a fixed loop on every request:

1. **Authorize** — read-only unless the request authorizes a change.
2. **Remember** — recover project context from Engram before asking.
3. **Explore** — read the existing code first.
4. **Classify** — small tasks stay inline; large tasks get a feature document.
5. **Implement** — one verifiable unit at a time, test-first where applicable.
6. **Verify** — report `command → result`.
7. **Persist** — save durable knowledge and close substantial sessions.

Delegation is opt-in by trigger: evidence budget, mapping, parallel writers, context backstop,
per-action work, high-risk verification and memory curation. Every handoff declares its
objective, allowed edit surfaces, constraints, invariants, acceptance check and return format.
Every code change closes with a `Risk:` line.

### Commit policy

- **Supervised (default):** no commit, push, publish, merge or release unless you ask.
- **Autonomous:** when you explicitly declare an automatic, headless or unsupervised run, the
  orchestrator may create work-unit commits on a feature branch with Conventional Commit
  messages. Push, pull requests, merge, release and destructive git operations still require an
  explicit request.

## Commands and skills

| Command | What it does |
| --- | --- |
| `/memo` | Show the active memory and orchestration configuration. |
| `/memo-recall <topic>` | Search project memory and answer with evidence. |
| `/memo-remember` | Save a durable decision, fix or discovery. |
| `/memo-handoff` | Write a resumable session summary before pausing or compacting. |
| `/memo-review` | Run a read-only independent review. |
| `/memo-agents` | Explain the installed agents and routing. |

Skills are auto-invoked by OpenCode when their description matches the task:
`memo-memory`, `memo-delegation`, `memo-handoff`, `memo-local-models`.

## TUI plugin

The bundled plugin installs under `plugins/memo-ai/` and is discovered automatically. It provides:

- The MeMo-AI wordmark in `home.footer`. It takes its colors from the active theme (Vesper when a
  token is missing) and switches to a one-line mark on small terminals.
- A `MEMO` status badge with a live Engram indicator: `●` connected, `◌` starting, red `●` failed,
  `○` not configured.
- A session sidebar block with the active Engram project and its latest memories, the session cost
  (with the subagent share), the context fill and, last, the session's subagents and their state.
  It starts the local Engram HTTP daemon when needed; set `MEMO_ENGRAM_AUTOSTART=0` to opt out.
- A `MeMo-AI · About` palette command and `/memo-about` slash command.
- A full-screen local-history Usage dashboard (activity, models, tools and projects) via
  `MeMo-AI · Usage` or `/memo-usage`. Plan quotas are not available from local history.
- A server-side `memo_status` tool for agents.
- A compaction hook that asks the summary to start with an Engram handoff order, so the agent
  saves a session summary before continuing. It stays out of the way while the Engram adapter
  plugin is active, because that plugin already injects its own.

Disable it with `--no-plugin`. Reconfigure with `memo-ai configure` at any time.

## Memory with Engram

MeMo-AI configures Engram as a local MCP server:

```json
{
  "mcp": {
    "servers": {
      "engram": {
        "type": "local",
        "command": ["/usr/bin/engram", "mcp", "--tools=agent"]
      }
    }
  }
}
```

If Engram is missing:

```sh
memo-ai engram status
memo-ai engram install   # downloads the latest release and verifies its checksum
```

See [docs/engram.md](docs/engram.md) for the memory protocol and troubleshooting.

## Local models

MeMo-AI detects Ollama (`:11434`), LM Studio (`:1234`) and vLLM (`:8000`) and offers their models
during the wizard. Any `provider/model` OpenCode supports can be entered manually.

```sh
memo-ai install --yes --model ollama/qwen3:8b
memo-ai install --yes --model lmstudio/qwen2.5-coder-7b
```

See [docs/local-models.md](docs/local-models.md) for capability and context-window guidance.

## Safety

- Only files recorded in `memo-ai/state.json` are removed.
- Files modified by you are skipped unless `--force` is used.
- Configuration is restored from the pre-install snapshot on uninstall.
- `--dry-run` shows every planned write without touching disk.
- The orchestrator commits only in a declared autonomous run; push, pull requests, merge and
  release always require an explicit request.
- No data leaves your machine except the optional Engram release download.

```sh
memo-ai uninstall          # restore config + remove installed files
memo-ai uninstall --force  # also remove files you modified
```

## Commands reference

```text
memo-ai [command] [flags]

Commands
  install       Install or reconfigure the stack (interactive)
  configure     Reconfigure agents, model and subagents
  doctor        Read-only health check (--json supported)
  agents        List agents, local models and current configuration
  engram        Engram status or install
  uninstall     Remove only what MeMo-AI installed
  version       Print the version

Global flags
  --lang es|en
  --yes
  --dry-run
  --agent <id>
  --model <provider/model>
  --subagent-model <provider/model>
  --no-subagents
  --no-engram
  --no-plugin
  --install-engram
  --force
  --restore
  --json
```

## Development

```sh
make test     # go test ./...
make vet      # go vet ./...
make fmt      # gofmt -w
make build    # bin/memo-ai
make install  # install to PREFIX/bin
```

Project layout:

```text
cmd/memo-ai/            entrypoint
internal/cli/           flag parsing, wizard, commands
internal/install/       asset writes, config merge, subagent policy
internal/uninstall/     safe removal and config restore
internal/config/        JSONC load/save and nested helpers
internal/detect/        OpenCode, Engram and local model detection
internal/doctor/        health checks
internal/engram/        release download, checksum and install
internal/assets/files/  embedded agents, skills, commands and plugin
packages/opencode-memo/ plugin source package
```

See [docs/architecture.md](docs/architecture.md) for the install lifecycle and data model.

## License

[MIT](LICENSE)
