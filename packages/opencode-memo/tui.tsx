/** @jsxImportSource @opentui/solid */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createSignal, onCleanup } from "solid-js"
import { autostartPlan } from "./engram"
import { totalTokens, longestStreak, peakDay, rangeFor, heatmap, heatRamp, monthLabels, projectLabel, fitRow, cachedShare, topVariant, modelLabel, duration, shareBar } from "./usage"
import type { Tokens, Activity, Model, RangeKey } from "./usage"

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
type MemoryView = { project: string; items: Observation[]; reachable: boolean; starting?: boolean }
let daemonAttempted = false
let daemonStart: Promise<void> | undefined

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
async function readMemory(directory: string): Promise<MemoryView> {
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

async function startEngram(binary: string, args: string[]) {
  const bun = (globalThis as {
    Bun?: { spawn?: (cmd: string[], options: { stdout: "ignore"; stderr: "ignore"; stdin: "ignore" }) => { exited: Promise<number> } }
  }).Bun
  if (!bun?.spawn) return
  try {
    const child = bun.spawn([binary, ...args], { stdout: "ignore", stderr: "ignore", stdin: "ignore" })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([child.exited, new Promise<void>((resolve) => { timer = setTimeout(resolve, 5000) })])
    } finally {
      if (timer) clearTimeout(timer)
    }
    // rc=1 can simply mean another TUI already started the daemon.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const response = await fetch(`${ENGRAM_URL}/health`, { signal: AbortSignal.timeout(300) })
        if (response.ok) return
      } catch {
        // The detached HTTP listener can take a moment to become available.
      }
      if (attempt < 5) await new Promise<void>((resolve) => setTimeout(resolve, 200))
    }
  } catch {
    // Missing binaries and spawn failures must not interrupt the sidebar.
  }
}

async function loadMemory(
  directory: string,
  mcpCommand: () => Promise<string[] | undefined>,
  onStarting: () => void,
): Promise<MemoryView> {
  const first = await readMemory(directory)
  if (first.reachable) return first
  if (!daemonAttempted) {
    const plan = autostartPlan(ENGRAM_URL, runtime?.env ?? {}, await mcpCommand().catch(() => undefined))
    if (!plan) return first
    // Another load may have reached this point while the MCP cache synced.
    if (!daemonAttempted) {
      daemonAttempted = true
      onStarting()
      daemonStart = startEngram(plan.binary, plan.args).finally(() => { daemonStart = undefined })
    } else if (daemonStart) {
      onStarting()
    }
  } else if (daemonStart) {
    onStarting()
  }
  if (daemonStart) await daemonStart
  return readMemory(directory)
}

/**
 * TUI part of MeMo-AI.
 *
 * The mark lives in the home footer and follows the active theme, with a
 * one-line version for small terminals. The footer badge shows whether the
 * Engram memory server is connected. The session sidebar shows project
 * memory, the session's subagents, cost and context fill. The palette command
 * also opens a local-history Usage view; About shows an orientation toast.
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
    const initialRefresh = refresh()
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
    const mcpCommand = async () => {
      await initialRefresh
      const servers = context.data.location.mcp.server.list(location()) as unknown as {
        name?: string; config?: { command?: unknown }; command?: unknown
      }[]
      const server = servers?.find((entry) => (entry.name ?? "").toLowerCase().includes("engram"))
      const command = server?.config?.command ?? server?.command
      return Array.isArray(command) && command.every((part) => typeof part === "string") ? command as string[] : undefined
    }
    const reloadMemory = async () => setMemory(await loadMemory(
      location().directory ?? runtime?.cwd?.() ?? ".",
      mcpCommand,
      () => setMemory({ project: "", items: [], reachable: false, starting: true }),
    ))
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
          {memory().starting ? (
            <text fg={c().muted as never}>{"  Starting Engram…"}</text>
          ) : !memory().reachable ? (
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

    type Stats = {
      range?: { from: number; to: number }
      sessions?: number; prompts?: number; steps?: number; subagents?: number; activeDays?: number; streak?: number; cost?: number
      tokens?: Tokens; activity?: Activity[]; models?: Model[]
      tools?: { totals?: { calls?: number; succeeded?: number; failed?: number; unfinished?: number }; usage?: { name: string; calls?: number; succeeded?: number; failed?: number; durationP50?: number }[] }
    }
    type ProjectRow = { id: string; name?: string; canonical?: string; stats?: Stats }
    const statsClient = (context.client as unknown as {
      experimental?: { session?: { stats?: (options: Record<string, unknown>) => Promise<unknown> } }
    }).experimental?.session?.stats
    const fetchStats = async (key: RangeKey, tools: "none" | "detail", project?: string): Promise<Stats> => {
      if (!statsClient) throw new Error("Usage stats are unavailable in this OpenCode version")
      const range = rangeFor(key)
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      const response = await statsClient({ from: range.from?.toString(), to: range.to?.toString(), project, timezone, tools })
      const result = response as { data?: { data?: Stats } | Stats }
      return (result?.data && "data" in result.data ? result.data.data : result?.data ?? response) as Stats
    }
    let previousRoute: ReturnType<typeof context.ui.router.current> | undefined
    const Usage = () => {
      const ctx = usePlugin()
      const size = useTerminalDimensions()
      const c = () => palette(ctx.theme)
      const width = () => Math.max(28, Math.min(100, size().width - 4))
      const [tab, setTab] = createSignal(0)
      const [range, setRange] = createSignal<RangeKey>("12m")
      const [stats, setStats] = createSignal<Stats>()
      const [error, setError] = createSignal("")
      const [loading, setLoading] = createSignal(false)
      const [projects, setProjects] = createSignal<ProjectRow[]>([])
      const [projectState, setProjectState] = createSignal<"idle" | "loading" | "ready" | "error">("idle")
      let request = 0
      let projectRequest = 0
      const load = async () => {
        const seq = ++request
        setLoading(true)
        setError("")
        try {
          const data = await fetchStats(range(), "detail")
          if (seq === request) setStats(data)
        } catch (cause) {
          if (seq === request) setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          if (seq === request) setLoading(false)
        }
      }
      const loadProjects = async (force = false) => {
        if (!force && projectState() !== "idle") return
        const seq = ++projectRequest
        setProjectState("loading")
        try {
          await ctx.data.project.sync()
          const entries = (ctx.data.project.list() ?? []) as ProjectRow[]
          const rows = await Promise.all(entries.slice(0, 12).map(async (entry) => ({
            ...entry, stats: await fetchStats(range(), "none", entry.id),
          })))
          if (seq === projectRequest) { setProjects(rows); setProjectState("ready") }
        } catch (cause) {
          if (seq === projectRequest) { setError(cause instanceof Error ? cause.message : String(cause)); setProjectState("error") }
        }
      }
      const choose = (index: number) => {
        setTab(index)
        if (index === 3) void loadProjects()
      }
      const nextRange = () => {
        const keys: RangeKey[] = ["7d", "30d", "12m", "all"]
        setRange(keys[(keys.indexOf(range()) + 1) % keys.length])
        setStats(undefined)
        ++projectRequest
        setProjects([])
        setProjectState("idle")
        void load()
        if (tab() === 3) void loadProjects()
      }
      const back = () => {
        const route = previousRoute
        if (route && route.type !== "plugin") ctx.ui.router.navigate(route)
        else if (route?.type === "plugin" && route.name !== "memo-ai.usage") ctx.ui.router.navigate(route)
        else ctx.ui.router.navigate({ type: "home" })
      }
      const disposeKeys = ctx.keymap.layer(() => ({
        commands: [
          { bind: "escape", run: back },
          { bind: "tab", run: () => choose((tab() + 1) % 4) },
          ...[0, 1, 2, 3].map((index) => ({ bind: String(index + 1), run: () => choose(index) })),
          { bind: "d", run: nextRange },
          { bind: "r", run: () => { void load(); if (tab() === 3) void loadProjects(true) } },
        ],
      }))
      onCleanup(() => { ++request; ++projectRequest; if (typeof disposeKeys === "function") disposeKeys() })
      void load()
      const line = (label: string, value: string) => (
        <box flexDirection="row"><text fg={c().muted as never}>{label.padEnd(19)}</text><text fg={c().top as never}>{value}</text></box>
      )
      const heading = (name: string) => <text fg={c().accent as never}>{name}</text>
      const percent = (n: number) => `${Math.round(n * 100)}%`
      const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`
      const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
      const overview = () => {
        const s = stats()!
        const activity = s.activity ?? []
        const grid = heatmap(activity, today(), Math.min(53, Math.max(1, Math.floor((width() - 6) / 2))))
        const ramp = heatRamp(c().rule, c().cursor)
        const peak = peakDay(activity)
        const top = [...(s.models ?? [])].sort((a, b) => (b.steps ?? 0) - (a.steps ?? 0))[0]
        const variant = topVariant(s.models ?? [])
        const totals = s.tools?.totals
        return (
          <box flexDirection="column">
            {heading("Summary")}
            {line("Tokens", compact(totalTokens(s.tokens)))}
            {line("Sessions", String(s.sessions ?? 0))}
            {line("Prompts", String(s.prompts ?? 0))}
            {line("Peak day", peak ? `${peak.date} · ${peak.steps ?? 0} steps` : "—")}
            {line("Current streak", days(s.streak ?? 0))}
            {line("Longest streak", days(longestStreak(activity)))}
            <box paddingTop={1} flexDirection="column">
              {heading("Activity")}
              <text fg={c().muted as never}>{"   " + monthLabels(grid.months, grid.rows[0].length)}</text>
              {grid.rows.map((row, index) => (
                <box flexDirection="row"><text fg={c().muted as never}>{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][index] + " "}</text>
                  {row.map((level) => <text fg={(level < 0 ? c().muted : ramp[level]) as never}>{level < 0 ? "  " : "■ "}</text>)}
                </box>
              ))}
              <box flexDirection="row">
                <text fg={c().muted as never}>{"Less "}</text>
                {ramp.map((color) => <text fg={color as never}>{"■ "}</text>)}
                <text fg={c().muted as never}>{"More"}</text>
              </box>
            </box>
            <box paddingTop={1} flexDirection="column">
              {heading("Insights")}
              {line("Steps / subagents", `${s.steps ?? 0} / ${s.subagents ?? 0}`)}
              {line("Active days", String(s.activeDays ?? 0))}
              {line("Cached input", percent(cachedShare(s.tokens)))}
              {line("Most used model", top ? clip(modelLabel(top.model), width() - 20) : "—")}
              {line("Reasoning variant", variant ? `${variant.variant} · ${percent(variant.share)}` : "—")}
              {line("Tool success", totals?.calls ? percent((totals.succeeded ?? 0) / totals.calls) : "—")}
              {line("Cost", money(s.cost ?? 0))}
            </box>
            <text fg={c().muted as never}>{"Plan quotas are not available: OpenCode only sees local history."}</text>
          </box>
        )
      }
      const modelsView = () => {
        const rows = [...(stats()?.models ?? [])].sort((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens))
        const max = totalTokens(rows[0]?.tokens)
        const sum = rows.reduce((n, item) => n + totalTokens(item.tokens), 0)
        return <box flexDirection="column">{heading("Models · by tokens")}
          {rows.length === 0 ? <text fg={c().muted as never}>{"No models recorded"}</text> : rows.map((item) => (
            <box flexDirection="row">
              <text fg={c().top as never}>{clip(modelLabel(item.model), Math.max(12, width() - 54)).padEnd(Math.max(12, width() - 54))}</text>
              <text fg={c().muted as never}>{` ${String(item.steps ?? 0).padStart(5)}  ${compact(totalTokens(item.tokens)).padStart(7)}  `}</text>
              <text fg={c().accent as never}>{shareBar(totalTokens(item.tokens), max, width() > 75 ? 20 : 6)}</text>
              <text fg={c().muted as never}>{` ${percent(sum ? totalTokens(item.tokens) / sum : 0)}  ${money(item.cost ?? 0)}`}</text>
            </box>
          ))}</box>
      }
      const toolsView = () => {
        const tools = stats()?.tools
        return <box flexDirection="column">{heading("Tools · by calls")}
          {[...(tools?.usage ?? [])].sort((a, b) => (b.calls ?? 0) - (a.calls ?? 0)).map((item) => (
            <text fg={c().top as never}>{fitRow(item.name, ` ${String(item.calls ?? 0).padStart(5)} calls  ${percent(item.calls ? (item.succeeded ?? 0) / item.calls : 0).padStart(4)} success  ${item.failed ?? 0} failed  ${duration(item.durationP50 ?? NaN)} p50`, width())}</text>
          ))}
          {line("Totals", `${tools?.totals?.calls ?? 0} calls · ${tools?.totals?.succeeded ?? 0} succeeded · ${tools?.totals?.failed ?? 0} failed · ${tools?.totals?.unfinished ?? 0} unfinished`)}
        </box>
      }
      const projectsView = () => <box flexDirection="column">{heading("Projects · by tokens")}
        {projectState() === "loading" ? <text fg={c().muted as never}>{"Loading…"}</text> : null}
        {projectState() === "ready" && !projects().some((entry) => (entry.stats?.steps ?? 0) > 0) ? <text fg={c().muted as never}>{"No projects recorded"}</text> : null}
        {[...projects()].filter((entry) => (entry.stats?.steps ?? 0) > 0).sort((a, b) => totalTokens(b.stats?.tokens) - totalTokens(a.stats?.tokens)).map((entry) => (
          <text fg={c().top as never}>{fitRow(projectLabel(entry), ` ${String(entry.stats?.sessions ?? 0).padStart(5)} sessions  ${String(entry.stats?.steps ?? 0).padStart(5)} steps  ${compact(totalTokens(entry.stats?.tokens)).padStart(7)} tokens`, width())}</text>
        ))}
      </box>
      return <box flexDirection="column" alignItems="center" width="100%">
        <box flexDirection="column" width={width()} paddingTop={1}>
          <text fg={c().accent as never}>{clip(`MeMo Usage · ${rangeFor(range()).label}`, width())}</text>
          <box flexDirection="row" paddingTop={1}>
            {["Overview", "Models", "Tools", "Projects"].map((name, index) => (
              <text fg={(tab() === index ? c().accent : c().muted) as never}>{width() >= 44 ? `${index + 1} ${name}  ` : clip(`${index + 1} ${name}`, Math.max(1, Math.floor(width() / 4) - 1)).padEnd(Math.floor(width() / 4))}</text>
            ))}
          </box>
          <text fg={c().rule as never}>{"─".repeat(width())}</text>
          {error() ? <text fg={c().error as never}>{clip(error(), width())}</text> : null}
          {loading() && !stats() ? <text fg={c().muted as never}>{"Loading…"}</text> : null}
          {stats() && !error() ? [overview, modelsView, toolsView, projectsView][tab()]() : null}
          <box paddingTop={1} flexDirection="column">
            <text fg={c().muted as never}>{"Statistics as of " + new Date().toLocaleDateString()}</text>
            <text fg={c().muted as never}>{"esc back · tab/1-4 view · d range · r refresh"}</text>
          </box>
        </box>
      </box>
    }
    const disposeUsage = context.ui.router.register({ name: "memo-ai.usage", render: () => <Usage /> })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "memo-ai.usage",
          title: "MeMo-AI · Usage",
          group: "MeMo-AI",
          palette: true,
          slash: { name: "memo-usage" },
          run: () => {
            previousRoute = context.ui.router.current()
            context.ui.router.navigate({ type: "plugin", name: "memo-ai.usage" })
          },
        },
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
      if (typeof disposeUsage === "function") disposeUsage()
    }
  },
})
