/** @jsxImportSource @opentui/solid */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createSignal } from "solid-js"

// Vesper palette: the MeMo identity, used only when the active theme does not
// resolve a token.
const VESPER = {
  white: "#FFFFFF",
  cream: "#FFE0C8",
  peach: "#FFC799",
  mint: "#99FFE4",
  muted: "#A0A0A0",
  rule: "#505050",
  red: "#FF8080",
}

type Color = unknown

/**
 * Reads the first theme token that resolves. Theme key names differ between
 * the published types (`default`, `subdued`) and the documented runtime names
 * (`base`, `muted`), so every lookup lists both.
 */
function token(theme: unknown, fallback: string, ...paths: string[]): Color {
  for (const path of paths) {
    let node: unknown = theme
    for (const key of path.split(".")) {
      node = node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined
    }
    if (node !== undefined && node !== null && typeof node !== "function") {
      if (typeof node !== "object" || "r" in (node as object) || "buffer" in (node as object)) return node
    }
  }
  return fallback
}

/** Semantic colors for the mark, derived from the active theme. */
function palette(theme: unknown) {
  return {
    top: token(theme, VESPER.white, "text.base", "text.default"),
    middle: token(theme, VESPER.cream, "hue.accent.200", "hue.accent.100"),
    accent: token(theme, VESPER.peach, "hue.accent.300", "hue.accent.400"),
    cursor: token(theme, VESPER.mint, "hue.cyan.300", "text.feedback.info.base", "text.feedback.info.default"),
    muted: token(theme, VESPER.muted, "text.muted", "text.subdued"),
    rule: token(theme, VESPER.rule, "border.base", "border.default"),
    ok: token(theme, VESPER.mint, "text.feedback.success.base", "text.feedback.success.default"),
    warn: token(theme, VESPER.peach, "text.feedback.warning.base", "text.feedback.warning.default"),
    error: token(theme, VESPER.red, "text.feedback.error.base", "text.feedback.error.default"),
  }
}

const letters = [
  "█▄ ▄█  █▀▀▀  █▄ ▄█  ",
  "█ ▀ █  █▀▀   █ ▀ █  ",
  "█   █  █▄▄▄  █   █  ",
]
const ring = ["█▀▀▀█", "█   █", "█▄▄▄█"]
const WIDTH = 28

// The full mark needs its width plus margin, and enough rows that the home
// prompt keeps its space.
const FULL_MIN_WIDTH = WIDTH + 12
const FULL_MIN_HEIGHT = 24

const FullMark = () => {
  const context = usePlugin()
  const c = () => palette(context.theme)
  const shade = () => [c().top, c().middle, c().accent]
  return (
    <box flexDirection="column" alignItems="center">
      <text> </text>
      {letters.map((line, i) => (
        <box flexDirection="row">
          <text fg={shade()[i] as never}>{line}</text>
          <text fg={c().accent as never}>{ring[i]}</text>
          <text fg={c().cursor as never}>{"  ▌"}</text>
        </box>
      ))}
      <text fg={c().rule as never}>{"─".repeat(WIDTH)}</text>
      <box flexDirection="row">
        <text fg={c().muted as never}>{"M - M   "}</text>
        <text fg={c().accent as never}>{"A I"}</text>
      </box>
    </box>
  )
}

const CompactMark = () => {
  const context = usePlugin()
  const c = () => palette(context.theme)
  return (
    <box flexDirection="row" justifyContent="center">
      <text fg={c().top as never}>{"MEM"}</text>
      <text fg={c().accent as never}>{"O"}</text>
      <text fg={c().cursor as never}>{" ▌ "}</text>
      <text fg={c().accent as never}>{"AI"}</text>
    </box>
  )
}

const Logo = () => {
  const size = useTerminalDimensions()
  const full = () => size().width >= FULL_MIN_WIDTH && size().height >= FULL_MIN_HEIGHT
  return <>{full() ? <FullMark /> : <CompactMark />}</>
}

type EngramState = "connected" | "pending" | "failed" | "off"

/** Maps the Engram MCP server status to the badge state. */
function engramState(servers: ReadonlyArray<{ name?: string; status?: { status?: string } }> | undefined): EngramState {
  const server = servers?.find((entry) => (entry.name ?? "").toLowerCase().includes("engram"))
  switch (server?.status?.status) {
    case "connected":
      return "connected"
    case "pending":
      return "pending"
    case "failed":
    case "needs_auth":
      return "failed"
    default:
      return "off"
  }
}

// ── Session sidebar ─────────────────────────────────────────────────────────

// The TUI runs in a JS runtime with `process`, but the plugin does not depend
// on Node typings.
const runtime = (globalThis as { process?: { env?: Record<string, string | undefined>; cwd?: () => string } }).process
const ENGRAM_URL = runtime?.env?.ENGRAM_URL || `http://127.0.0.1:${runtime?.env?.ENGRAM_PORT || "7437"}`
const MEMORY_ROWS = 4
const SUBAGENT_ROWS = 5
const LINE = 30

type Observation = { id?: number; type?: string; title?: string }
type MemoryView = { project: string; items: Observation[]; reachable: boolean }

/** Shortens text to the sidebar width with an ellipsis. */
function clip(text: string, width: number): string {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length <= width ? clean : clean.slice(0, Math.max(0, width - 1)) + "…"
}

/** Formats a USD amount for the sidebar. */
function money(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00"
  return value < 0.01 ? "<$0.01" : `$${value.toFixed(2)}`
}

/** Formats a token count as 950, 12k or 1.2M. */
function compact(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`
  return String(Math.max(0, Math.round(tokens)))
}

type SessionLike = {
  id: string
  parentID?: string
  agent?: string
  title?: string
  cost?: number
  outcome?: string
  time?: { created?: number }
}

type SubagentRow = { id: string; name: string; state: "working" | "done" | "failed" | "stopped" }

/** Children of the root session, newest first, with a display state. */
function subagentRows(
  rootID: string,
  family: string[],
  get: (id: string) => SessionLike | undefined,
  status: (id: string) => string,
): SubagentRow[] {
  return family
    .filter((id) => id !== rootID)
    .map((id) => get(id))
    .filter((info): info is SessionLike => info !== undefined)
    .sort((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0))
    .slice(0, SUBAGENT_ROWS)
    .map((info) => {
      const state: SubagentRow["state"] =
        status(info.id) === "running"
          ? "working"
          : info.outcome === "failed"
            ? "failed"
            : info.outcome === "interrupted"
              ? "stopped"
              : "done"
      return { id: info.id, name: info.agent ?? info.title ?? "subagent", state }
    })
}

/** Cost of the root session alone and of the whole family. */
function costs(rootID: string, family: string[], get: (id: string) => SessionLike | undefined) {
  const own = get(rootID)?.cost ?? 0
  const total = family.reduce((sum, id) => sum + (get(id)?.cost ?? 0), 0)
  return { own, subagents: Math.max(0, total - own), total: Math.max(total, own) }
}

type MessageLike = {
  type?: string
  model?: { id?: string; providerID?: string }
  tokens?: { input?: number; output?: number; cache?: { read?: number; write?: number } }
}
type ModelLike = { id?: string; modelID?: string; providerID?: string; limit?: { context?: number; input?: number } }

/**
 * Context fill from the latest assistant message: the prompt it sent (input
 * plus cached tokens) and its output, against the model's window.
 */
function contextFill(messages: MessageLike[], models: ModelLike[]) {
  const last = [...messages].reverse().find((message) => message.type === "assistant" && message.tokens)
  if (!last?.tokens) return undefined
  const t = last.tokens
  const used = (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0) + (t.output ?? 0)
  const model = models.find(
    (entry) =>
      entry.providerID === last.model?.providerID && (entry.id === last.model?.id || entry.modelID === last.model?.id),
  )
  const limit = model?.limit?.input ?? model?.limit?.context
  return { used, limit, percent: limit ? Math.min(100, Math.round((used / limit) * 100)) : undefined }
}

/** Reads the active Engram project and its latest observations over HTTP. */
async function loadMemory(directory: string): Promise<MemoryView> {
  const get = async (path: string) => {
    const response = await fetch(`${ENGRAM_URL}${path}`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) throw new Error(String(response.status))
    return response.json() as Promise<unknown>
  }
  try {
    const current = (await get(`/project/current?cwd=${encodeURIComponent(directory)}`)) as { project?: string }
    const project = current?.project ?? ""
    if (!project) return { project: "", items: [], reachable: true }
    const items = (await get(
      `/observations?project=${encodeURIComponent(project)}&limit=${MEMORY_ROWS}&sort=created_at:desc`,
    )) as Observation[]
    return { project, items: Array.isArray(items) ? items.slice(0, MEMORY_ROWS) : [], reachable: true }
  } catch {
    return { project: "", items: [], reachable: false }
  }
}

/**
 * TUI part of MeMo-AI.
 *
 * The mark lives in the home footer and follows the active theme, with a
 * one-line version for small terminals. The footer badge shows whether the
 * Engram memory server is connected. The session sidebar shows project
 * memory, the session's subagents, cost and context fill. The palette command
 * only shows a short orientation toast.
 */
export default Plugin.define({
  id: "memo-ai.tui",
  setup(context) {
    const [engram, setEngram] = createSignal<EngramState>("pending")
    const location = () => context.location ?? context.data.location.default()

    const refresh = async () => {
      try {
        await context.data.location.mcp.server.sync(location())
        setEngram(engramState(context.data.location.mcp.server.list(location())))
      } catch {
        setEngram("off")
      }
    }
    void refresh()
    const stopStatus = context.data.on("mcp.status.changed", () => void refresh())

    const disposeLogo = context.ui.slot({
      prepend: "home.footer",
      render: () => <Logo />,
    })

    const Badge = () => {
      const ctx = usePlugin()
      const c = () => palette(ctx.theme)
      const dot = () => {
        switch (engram()) {
          case "connected":
            return { glyph: "●", color: c().ok, hint: "" }
          case "pending":
            return { glyph: "◌", color: c().warn, hint: "" }
          case "failed":
            return { glyph: "●", color: c().error, hint: " engram" }
          default:
            return { glyph: "○", color: c().muted, hint: " no engram" }
        }
      }
      return (
        <box flexDirection="row">
          <text fg={c().accent as never}>{"MEMO "}</text>
          <text fg={dot().color as never}>{dot().glyph}</text>
          <text fg={c().muted as never}>{dot().hint}</text>
        </box>
      )
    }

    const disposeBadge = context.ui.slot({
      append: "home.footer.status",
      render: () => <Badge />,
    })

    // Session data reads come from the client cache. Bump a tick on server
    // events, coalesced so streaming deltas do not redraw on every token.
    const [tick, setTick] = createSignal(0)
    let tickTimer: ReturnType<typeof setTimeout> | undefined
    const stopEvents = context.data.listen(() => {
      if (tickTimer) return
      tickTimer = setTimeout(() => {
        tickTimer = undefined
        setTick((n) => n + 1)
      }, 400)
    })

    // Project memory refreshes on mount, when a session goes idle (a turn may
    // have saved something) and every minute.
    const [memory, setMemory] = createSignal<MemoryView>({ project: "", items: [], reachable: true })
    const reloadMemory = async () => setMemory(await loadMemory(location().directory ?? runtime?.cwd?.() ?? "."))
    void reloadMemory()
    const memoryTimer = setInterval(() => void reloadMemory(), 60_000)
    const stopIdle = context.data.on("session.status", (event) => {
      if (event.data.status.type === "idle") void reloadMemory()
    })

    const Sidebar = (props: { sessionID: string }) => {
      const ctx = usePlugin()
      const c = () => palette(ctx.theme)
      const root = () => {
        tick()
        return ctx.data.session.root(props.sessionID) || props.sessionID
      }
      const family = () => {
        tick()
        return ctx.data.session.family(root())
      }
      const lookup = (id: string) => ctx.data.session.get(id) as SessionLike | undefined
      const agents = () => subagentRows(root(), family(), lookup, (id) => ctx.data.session.status(id))
      const money$ = () => costs(root(), family(), lookup)
      const fill = () => {
        tick()
        const messages = ctx.data.session.message.list(props.sessionID) as MessageLike[]
        const models = (ctx.data.location.model.list(location()) ?? []) as ModelLike[]
        return contextFill(messages, models)
      }
      const stateGlyph = (state: SubagentRow["state"]) =>
        state === "working"
          ? { glyph: "◌", color: c().warn }
          : state === "failed"
            ? { glyph: "✗", color: c().error }
            : state === "stopped"
              ? { glyph: "■", color: c().muted }
              : { glyph: "✓", color: c().ok }
      const fillColor = () => {
        const percent = fill()?.percent ?? 0
        return percent >= 85 ? c().error : percent >= 65 ? c().warn : c().ok
      }

      return (
        <box flexDirection="column" paddingTop={1}>
          <box flexDirection="row">
            <text fg={c().accent as never}>{"MeMo "}</text>
            <text fg={c().muted as never}>{memory().project ? `· ${memory().project}` : ""}</text>
          </box>

          <text fg={c().muted as never}>{"Memory"}</text>
          {!memory().reachable ? (
            <text fg={c().error as never}>{"  Engram unreachable"}</text>
          ) : memory().items.length === 0 ? (
            <text fg={c().muted as never}>{memory().project ? "  Nothing saved yet" : "  No project resolved"}</text>
          ) : (
            memory().items.map((item) => (
              <box flexDirection="row">
                <text fg={c().cursor as never}>{"  " + clip(item.type ?? "note", 9).padEnd(10)}</text>
                <text fg={c().top as never}>{clip(item.title ?? "", LINE - 12)}</text>
              </box>
            ))
          )}

          <box flexDirection="column" paddingTop={1}>
            <box flexDirection="row">
              <text fg={c().muted as never}>{"Cost     "}</text>
              <text fg={c().top as never}>{money(money$().total)}</text>
              <text fg={c().muted as never}>
                {money$().subagents > 0 ? `  (subagents ${money(money$().subagents)})` : ""}
              </text>
            </box>
            {fill() ? (
              <box flexDirection="row">
                <text fg={c().muted as never}>{"Context  "}</text>
                <text fg={fillColor() as never}>
                  {fill()?.percent !== undefined ? `${fill()?.percent}%` : compact(fill()?.used ?? 0)}
                </text>
                <text fg={c().muted as never}>
                  {fill()?.limit ? `  ${compact(fill()?.used ?? 0)} / ${compact(fill()?.limit ?? 0)}` : ""}
                </text>
              </box>
            ) : null}
          </box>

          {agents().length > 0 ? (
            <box flexDirection="column" paddingTop={1}>
              <text fg={c().muted as never}>{"Subagents"}</text>
              {agents().map((row) => (
                <box flexDirection="row">
                  <text fg={stateGlyph(row.state).color as never}>{"  " + stateGlyph(row.state).glyph + " "}</text>
                  <text fg={c().top as never}>{clip(row.name, LINE - 14).padEnd(LINE - 13)}</text>
                  <text fg={c().muted as never}>{row.state}</text>
                </box>
              ))}
            </box>
          ) : null}
        </box>
      )
    }

    const disposeSidebar = context.ui.slot({
      append: "sidebar.content",
      render: ({ sessionID }) => <Sidebar sessionID={sessionID} />,
    })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "memo-ai.about",
          title: "MeMo-AI · About",
          group: "MeMo-AI",
          palette: true,
          slash: { name: "memo-about" },
          run: () =>
            context.ui.toast.show({
              title: "MeMo-AI",
              message:
                "Memory · Orchestration · Evidence. Engram: " +
                engram() +
                ". Try /memo, /memo-recall or /memo-handoff.",
              variant: "info",
              duration: 6000,
            }),
        },
      ],
    }))

    return () => {
      stopStatus()
      stopEvents()
      stopIdle()
      clearInterval(memoryTimer)
      if (tickTimer) clearTimeout(tickTimer)
      if (typeof disposeLogo === "function") disposeLogo()
      if (typeof disposeBadge === "function") disposeBadge()
      if (typeof disposeSidebar === "function") disposeSidebar()
    }
  },
})
