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

/**
 * TUI part of MeMo-AI.
 *
 * The mark lives in the home footer and follows the active theme, with a
 * one-line version for small terminals. The footer badge shows whether the
 * Engram memory server is connected. The palette command only shows a short
 * orientation toast.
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
      if (typeof disposeLogo === "function") disposeLogo()
      if (typeof disposeBadge === "function") disposeBadge()
    }
  },
})
